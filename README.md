# ⚡ Quicker

> Share any file — image, video, audio, text — via a **6-digit code**. Files auto-delete when the timer expires.

## Stack
| Layer | Tech |
|-------|------|
| Frontend | React 19 + Vite + Tailwind CSS 4 |
| Backend  | Python FastAPI + Uvicorn |
| Database | Neon PostgreSQL (upload metadata) |
| Storage  | Neon Object Storage (S3-compatible) |

## Features
- 📤 Upload any file type (image, video, audio, text, documents)
- ⏱ Set expiry: 10min · 20min · 30min · 1h · 3h · 6h · 12h · 1 day
- 🔢 Get a **6-digit code** to share
- 🔍 Anyone with the code can download the file
- 🗑 Files **automatically deleted** from storage + DB after expiry

## Quick Start

### 1. Backend
```powershell
cd backend
pip install -r requirements.txt
# copy .env.example → .env.local and fill in Neon credentials
uvicorn main:app --reload --port 8000
```

### 2. Frontend
```powershell
cd frontend
npm install
npm run dev
```
Open http://localhost:5173

### 3. Or run both at once
```powershell
.\start.ps1
```

## Environment Variables

Copy `.env.example` to `.env.local` in the **project root**:

| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | Neon PostgreSQL connection string |
| `AWS_ACCESS_KEY_ID` | Neon Object Storage key |
| `AWS_SECRET_ACCESS_KEY` | Neon Object Storage secret |
| `AWS_ENDPOINT_URL_S3` | Neon S3 endpoint |
| `STORAGE_BUCKET_NAME` | Bucket name (default: `quicker-uploads`) |

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/upload` | Upload file, returns `{code, expires_at, filename}` |
| `GET`  | `/info/{code}` | Get file metadata by code |
| `GET`  | `/fetch/{code}` | Stream/download file |
| `GET`  | `/health` | Health check |

## Neon Setup
```powershell
# From project root:
neon init -y --org-id org-wandering-salad-26876659 --project-id lucky-cherry-88048386 --branch production --services postgres,object-storage
neon deploy
```
