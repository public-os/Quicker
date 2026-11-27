import psycopg2, psycopg2.extras, random, string
from datetime import datetime, timezone, timedelta

DB = "postgresql://neondb_owner:npg_SvxBo4e2jlXp@ep-wispy-sky-bewgasle-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require"

conn = psycopg2.connect(DB, cursor_factory=psycopg2.extras.RealDictCursor)
cur = conn.cursor()

# 1) INSERT (simulate upload)
code = "".join(random.choices(string.digits, k=6))
expires = datetime.now(timezone.utc) + timedelta(minutes=10)
cur.execute(
    "INSERT INTO uploads (code,bucket,object_key,filename,mimetype,expires_at) VALUES (%s,%s,%s,%s,%s,%s)",
    (code, "quicker-uploads", code + "/test.txt", "test.txt", "text/plain", expires),
)
conn.commit()
print("[1] INSERT OK  code=" + code)

# 2) SELECT by code
cur.execute(
    "SELECT code,filename,mimetype,expires_at FROM uploads WHERE code=%s AND expires_at > NOW()",
    (code,),
)
row = cur.fetchone()
print("[2] SELECT OK  file=" + row["filename"] + "  mime=" + row["mimetype"])

# 3) Cleanup
cur.execute("DELETE FROM uploads WHERE code=%s", (code,))
conn.commit()
print("[3] DELETE OK  (auto-cleanup simulation)")

conn.close()
print("=== All DB tests PASSED ===")
