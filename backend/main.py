"""
Quicker – FastAPI backend
Handles: file upload → Neon Object Storage, metadata → Neon PostgreSQL,
         code generation, file retrieval, auto-expiry cleanup.
"""

import os
import io
import random
import string
import asyncio
import zipfile
from datetime import datetime, timezone, timedelta

import boto3
import botocore
import psycopg2
import psycopg2.extras
from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse, JSONResponse
from pydantic import BaseModel
from dotenv import load_dotenv
from contextlib import asynccontextmanager
import pytz
from apscheduler.schedulers.asyncio import AsyncIOScheduler

load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), "..", ".env.local"))
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), "..", ".env"))

# ─── Neon PostgreSQL ───────────────────────────────────────────────────────────
DATABASE_URL = os.environ.get("DATABASE_URL") or os.environ.get("POSTGRES_URL")

def get_db():
    return psycopg2.connect(DATABASE_URL, cursor_factory=psycopg2.extras.RealDictCursor)

def init_db():
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        CREATE TABLE IF NOT EXISTS uploads (
            id           SERIAL PRIMARY KEY,
            code         VARCHAR(6)   NOT NULL UNIQUE,
            bucket       TEXT         NOT NULL DEFAULT '',
            object_key   TEXT         NOT NULL DEFAULT '',
            filename     TEXT         NOT NULL,
            mimetype     TEXT         NOT NULL,
            kind         VARCHAR(10)  NOT NULL DEFAULT 'file',
            text_content TEXT,
            expires_at   TIMESTAMPTZ  NOT NULL,
            created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
        );
        ALTER TABLE uploads ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'file';
        ALTER TABLE uploads ADD COLUMN IF NOT EXISTS text_content TEXT;
        CREATE INDEX IF NOT EXISTS idx_code ON uploads(code);
        CREATE INDEX IF NOT EXISTS idx_expires ON uploads(expires_at);
        CREATE TABLE IF NOT EXISTS upload_files (
            id         SERIAL PRIMARY KEY,
            upload_id  INTEGER NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
            bucket     TEXT    NOT NULL DEFAULT '',
            object_key TEXT    NOT NULL DEFAULT '',
            filename   TEXT    NOT NULL,
            mimetype   TEXT    NOT NULL,
            size_bytes BIGINT  NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_upload_files_upload_id ON upload_files(upload_id);
    """)
    conn.commit()
    cur.close()
    conn.close()

# ─── Neon Object Storage (S3-compatible) ──────────────────────────────────────
BUCKET_NAME  = os.environ.get("STORAGE_BUCKET_NAME")  or os.environ.get("AWS_BUCKET_NAME", "quicker-uploads")
ENDPOINT_URL = os.environ.get("STORAGE_ENDPOINT_URL") or os.environ.get("AWS_ENDPOINT_URL_S3")
AWS_KEY      = os.environ.get("AWS_ACCESS_KEY_ID")
AWS_SECRET   = os.environ.get("AWS_SECRET_ACCESS_KEY")
AWS_REGION   = os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION", "us-east-2")

def get_s3():
    if not AWS_KEY or not AWS_SECRET or not ENDPOINT_URL:
        raise HTTPException(503, "Object Storage not configured. Run `neon login` then `neon deploy` to get storage credentials.")
    return boto3.client(
        "s3",
        endpoint_url=ENDPOINT_URL,
        aws_access_key_id=AWS_KEY,
        aws_secret_access_key=AWS_SECRET,
        region_name=AWS_REGION,
    )

def ensure_bucket():
    if not AWS_KEY or not AWS_SECRET or not ENDPOINT_URL:
        print("[storage] ⚠ Object Storage env vars not set — file uploads will fail until configured.")
        return
    s3 = get_s3()
    try:
        s3.head_bucket(Bucket=BUCKET_NAME)
        print(f"[storage] ✅ Bucket '{BUCKET_NAME}' ready")
    except botocore.exceptions.ClientError as e:
        code = e.response["Error"]["Code"]
        if code in ("404", "NoSuchBucket"):
            s3.create_bucket(Bucket=BUCKET_NAME)
            print(f"[storage] ✅ Created bucket '{BUCKET_NAME}'")
        else:
            print(f"[storage] ⚠ Bucket check failed: {e}")

# ─── Code generator ───────────────────────────────────────────────────────────
def generate_code(length: int = 6) -> str:
    return "".join(random.choices(string.digits, k=length))

def unique_code(conn) -> str:
    for _ in range(20):
        code = generate_code()
        cur = conn.cursor()
        cur.execute("SELECT 1 FROM uploads WHERE code = %s", (code,))
        if not cur.fetchone():
            cur.close()
            return code
        cur.close()
    raise RuntimeError("Could not generate a unique code")

# ─── Cleanup scheduler ────────────────────────────────────────────────────────
def delete_expired():
    try:
        conn = get_db()
        cur = conn.cursor()
        cur.execute(
            "SELECT id, bucket, object_key, kind FROM uploads WHERE expires_at <= NOW()"
        )
        rows = cur.fetchall()
        if rows:
            ids = [r["id"] for r in rows]
            cur.execute(
                "SELECT bucket, object_key FROM upload_files WHERE upload_id = ANY(%s)",
                (ids,),
            )
            child_rows = cur.fetchall()

            s3 = None
            for row in rows:
                if row.get("kind", "file") == "file" and row.get("object_key"):
                    try:
                        if s3 is None:
                            s3 = get_s3()
                        s3.delete_object(Bucket=row["bucket"], Key=row["object_key"])
                    except Exception:
                        pass
            for crow in child_rows:
                if crow.get("object_key"):
                    try:
                        if s3 is None:
                            s3 = get_s3()
                        s3.delete_object(Bucket=crow["bucket"], Key=crow["object_key"])
                    except Exception:
                        pass
            cur.execute("DELETE FROM uploads WHERE id = ANY(%s)", (ids,))
            conn.commit()
            print(f"[cleanup] Deleted {len(rows)} expired upload(s)")
        cur.close()
        conn.close()
    except Exception as e:
        print(f"[cleanup] Error: {e}")

@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    ensure_bucket()
    scheduler = AsyncIOScheduler(timezone=pytz.UTC)
    scheduler.add_job(delete_expired, "interval", seconds=60)
    scheduler.start()
    yield
    scheduler.shutdown()

# ─── FastAPI app ──────────────────────────────────────────────────────────────
app = FastAPI(title="Quicker API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

DURATION_OPTIONS = {
    "10min":  10 * 60,
    "20min":  20 * 60,
    "30min":  30 * 60,
    "1hour":  60 * 60,
    "3hour":  3  * 60 * 60,
    "6hour":  6  * 60 * 60,
    "12hour": 12 * 60 * 60,
    "1day":   24 * 60 * 60,
}

# ── POST /upload ───────────────────────────────────────────────────────────────
@app.post("/upload")
async def upload_file(
    files:    list[UploadFile] | None = File(None),
    file:     UploadFile | None       = File(None),
    duration: str                     = Form("10min"),
):
    if duration not in DURATION_OPTIONS:
        raise HTTPException(400, f"duration must be one of {list(DURATION_OPTIONS)}")

    upload_list = [f for f in (files or []) if f and f.filename]
    if not upload_list and file and file.filename:
        upload_list = [file]
    if not upload_list:
        raise HTTPException(400, "Please upload at least one file.")

    secs       = DURATION_OPTIONS[duration]
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=secs)

    conn = get_db()
    code = unique_code(conn)
    s3   = get_s3()
    cur  = conn.cursor()

    if len(upload_list) == 1:
        single     = upload_list[0]
        content    = await single.read()
        mimetype   = single.content_type or "application/octet-stream"
        object_key = f"{code}/{single.filename}"

        s3.put_object(
            Bucket=BUCKET_NAME,
            Key=object_key,
            Body=content,
            ContentType=mimetype,
        )

        cur.execute(
            """
            INSERT INTO uploads (code, bucket, object_key, filename, mimetype, kind, expires_at)
            VALUES (%s, %s, %s, %s, %s, 'file', %s)
            """,
            (code, BUCKET_NAME, object_key, single.filename, mimetype, expires_at),
        )
        conn.commit()
        cur.close()
        conn.close()

        return {
            "code":       code,
            "expires_at": expires_at.isoformat(),
            "filename":   single.filename,
            "kind":       "file",
            "files":      [{"filename": single.filename, "mimetype": mimetype, "size_bytes": len(content)}],
        }

    # Multiple files
    summary_name = f"{len(upload_list)} files"
    cur.execute(
        """
        INSERT INTO uploads (code, bucket, object_key, filename, mimetype, kind, expires_at)
        VALUES (%s, %s, '', %s, 'application/zip', 'multi', %s)
        RETURNING id
        """,
        (code, BUCKET_NAME, summary_name, expires_at),
    )
    upload_id = cur.fetchone()["id"]

    uploaded_meta = []
    for idx, f in enumerate(upload_list):
        content    = await f.read()
        mimetype   = f.content_type or "application/octet-stream"
        object_key = f"{code}/{idx}_{f.filename}"

        s3.put_object(
            Bucket=BUCKET_NAME,
            Key=object_key,
            Body=content,
            ContentType=mimetype,
        )

        cur.execute(
            """
            INSERT INTO upload_files (upload_id, bucket, object_key, filename, mimetype, size_bytes)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            (upload_id, BUCKET_NAME, object_key, f.filename, mimetype, len(content)),
        )
        uploaded_meta.append({
            "filename":   f.filename,
            "mimetype":   mimetype,
            "size_bytes": len(content),
        })

    conn.commit()
    cur.close()
    conn.close()

    return {
        "code":       code,
        "expires_at": expires_at.isoformat(),
        "filename":   summary_name,
        "kind":       "multi",
        "files":      uploaded_meta,
    }

# ── POST /upload-text ──────────────────────────────────────────────────────────
class TextUploadRequest(BaseModel):
    text: str
    duration: str = "10min"

@app.post("/upload-text")
def upload_text(payload: TextUploadRequest):
    if not payload.text.strip():
        raise HTTPException(400, "Text content cannot be empty")
    if payload.duration not in DURATION_OPTIONS:
        raise HTTPException(400, f"duration must be one of {list(DURATION_OPTIONS)}")

    secs       = DURATION_OPTIONS[payload.duration]
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=secs)

    conn = get_db()
    code = unique_code(conn)

    cur = conn.cursor()
    cur.execute(
        """
        INSERT INTO uploads (code, bucket, object_key, filename, mimetype, kind, text_content, expires_at)
        VALUES (%s, '', '', 'Shared Text', 'text/plain', 'text', %s, %s)
        """,
        (code, payload.text, expires_at),
    )
    conn.commit()
    cur.close()
    conn.close()

    return {
        "code":       code,
        "expires_at": expires_at.isoformat(),
        "filename":   "Shared Text",
        "kind":       "text",
    }

# ── GET /fetch/{code} ─────────────────────────────────────────────────────────
@app.get("/fetch/{code}")
def fetch_file(code: str, file_id: int | None = None):
    conn = get_db()
    cur  = conn.cursor()
    cur.execute(
        "SELECT * FROM uploads WHERE code = %s AND expires_at > NOW()",
        (code.strip(),),
    )
    row = cur.fetchone()

    if not row:
        cur.close()
        conn.close()
        raise HTTPException(404, "Code not found or file has expired")

    if row.get("kind") == "text":
        cur.close()
        conn.close()
        return StreamingResponse(
            io.BytesIO((row.get("text_content") or "").encode("utf-8")),
            media_type="text/plain; charset=utf-8",
            headers={
                "X-Expires-At": row["expires_at"].isoformat(),
            },
        )

    if row.get("kind") == "multi":
        cur.execute(
            "SELECT * FROM upload_files WHERE upload_id = %s ORDER BY id ASC",
            (row["id"],),
        )
        file_rows = cur.fetchall()
        cur.close()
        conn.close()

        if not file_rows:
            raise HTTPException(404, "Files not found")

        s3 = get_s3()
        if file_id is not None:
            target = next((f for f in file_rows if f["id"] == file_id), None)
            if not target:
                raise HTTPException(404, "File not found in this upload")
            try:
                obj = s3.get_object(Bucket=target["bucket"], Key=target["object_key"])
            except botocore.exceptions.ClientError:
                raise HTTPException(404, "File not found in storage")
            return StreamingResponse(
                io.BytesIO(obj["Body"].read()),
                media_type=target["mimetype"],
                headers={
                    "Content-Disposition": f'inline; filename="{target["filename"]}"',
                    "X-Expires-At":        row["expires_at"].isoformat(),
                },
            )

        # Bundle all files into a ZIP archive
        zip_buf = io.BytesIO()
        seen_names: dict[str, int] = {}
        with zipfile.ZipFile(zip_buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for f in file_rows:
                try:
                    obj = s3.get_object(Bucket=f["bucket"], Key=f["object_key"])
                    data = obj["Body"].read()
                except botocore.exceptions.ClientError:
                    continue
                name = f["filename"]
                if name in seen_names:
                    seen_names[name] += 1
                    base, ext = os.path.splitext(name)
                    arcname = f"{base} ({seen_names[name]}){ext}"
                else:
                    seen_names[name] = 0
                    arcname = name
                zf.writestr(arcname, data)
        zip_buf.seek(0)
        return StreamingResponse(
            zip_buf,
            media_type="application/zip",
            headers={
                "Content-Disposition": f'attachment; filename="quicker-{row["code"]}.zip"',
                "X-Expires-At":        row["expires_at"].isoformat(),
            },
        )

    cur.close()
    conn.close()

    s3 = get_s3()
    try:
        obj = s3.get_object(Bucket=row["bucket"], Key=row["object_key"])
    except botocore.exceptions.ClientError:
        raise HTTPException(404, "File not found in storage")

    return StreamingResponse(
        io.BytesIO(obj["Body"].read()),
        media_type=row["mimetype"],
        headers={
            "Content-Disposition": f'inline; filename="{row["filename"]}"',
            "X-Expires-At":        row["expires_at"].isoformat(),
        },
    )

# ── GET /info/{code} ─────────────────────────────────────────────────────────
@app.get("/info/{code}")
def file_info(code: str):
    conn = get_db()
    cur  = conn.cursor()
    cur.execute(
        "SELECT id, code, filename, mimetype, kind, text_content, expires_at, created_at FROM uploads WHERE code = %s AND expires_at > NOW()",
        (code.strip(),),
    )
    row = cur.fetchone()

    if not row:
        cur.close()
        conn.close()
        raise HTTPException(404, "Code not found or file has expired")

    files_list = None
    if row.get("kind") == "multi":
        cur.execute(
            "SELECT id, filename, mimetype, size_bytes FROM upload_files WHERE upload_id = %s ORDER BY id ASC",
            (row["id"],),
        )
        files_list = [dict(r) for r in cur.fetchall()]

    cur.close()
    conn.close()

    return {
        "code":         row["code"],
        "filename":     row["filename"],
        "mimetype":     row["mimetype"],
        "kind":         row.get("kind", "file"),
        "text_content": row.get("text_content"),
        "files":        files_list,
        "expires_at":   row["expires_at"].isoformat(),
        "created_at":   row["created_at"].isoformat(),
    }

# ── DELETE /upload/{code} ─────────────────────────────────────────────────────
@app.delete("/upload/{code}")
def stop_upload(code: str):
    conn = get_db()
    cur  = conn.cursor()
    cur.execute(
        "SELECT id, bucket, object_key, kind FROM uploads WHERE code = %s",
        (code.strip(),),
    )
    row = cur.fetchone()

    if not row:
        cur.close()
        conn.close()
        raise HTTPException(404, "Code not found or already stopped")

    s3 = None
    if row.get("kind", "file") == "file" and row.get("object_key"):
        try:
            s3 = get_s3()
            s3.delete_object(Bucket=row["bucket"], Key=row["object_key"])
        except Exception:
            pass
    elif row.get("kind") == "multi":
        cur.execute(
            "SELECT bucket, object_key FROM upload_files WHERE upload_id = %s",
            (row["id"],),
        )
        for crow in cur.fetchall():
            if crow.get("object_key"):
                try:
                    if s3 is None:
                        s3 = get_s3()
                    s3.delete_object(Bucket=crow["bucket"], Key=crow["object_key"])
                except Exception:
                    pass

    cur.execute("DELETE FROM uploads WHERE id = %s", (row["id"],))
    conn.commit()
    cur.close()
    conn.close()

    return {"status": "stopped", "code": code.strip()}

# ── GET /health ───────────────────────────────────────────────────────────────
@app.get("/health")
def health():
    return {"status": "ok"}
