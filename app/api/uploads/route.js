import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { NextResponse } from "next/server";

const projectRoot = path.resolve(process.cwd(), "..", "coco_execs");
const uploadsRoot = path.join(projectRoot, "uploads");
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

const EXTENSIONS = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/bmp": ".bmp",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
};
const CONTENT_TYPES = Object.fromEntries(
  Object.entries(EXTENSIONS).map(([type, extension]) => [extension, type]),
);

function resolveUpload(relativePath) {
  const resolvedPath = path.resolve(projectRoot, relativePath ?? "");
  return resolvedPath.startsWith(uploadsRoot + path.sep) ? resolvedPath : null;
}

export async function POST(request) {
  const contentType = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const extension = EXTENSIONS[contentType];
  if (!extension) {
    return NextResponse.json({ error: `Unsupported media type: ${contentType || "unknown"}` }, { status: 415 });
  }

  const body = Buffer.from(await request.arrayBuffer());
  if (body.length === 0) {
    return NextResponse.json({ error: "Empty file." }, { status: 400 });
  }
  if (body.length > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: "File is too large (max 100MB)." }, { status: 413 });
  }

  await mkdir(uploadsRoot, { recursive: true });
  const relativePath = `uploads/${randomUUID().replaceAll("-", "").slice(0, 16)}${extension}`;
  await writeFile(path.join(projectRoot, relativePath), body);

  return NextResponse.json({
    path: relativePath,
    absolutePath: path.join(projectRoot, relativePath),
    type: contentType,
    size: body.length,
    url: `/api/uploads?path=${encodeURIComponent(relativePath)}`,
  });
}

export async function GET(request) {
  const resolvedPath = resolveUpload(new URL(request.url).searchParams.get("path"));
  if (!resolvedPath) {
    return new Response("Invalid path.", { status: 400 });
  }

  try {
    const file = await readFile(resolvedPath);
    return new Response(file, {
      status: 200,
      headers: {
        "Content-Type": CONTENT_TYPES[path.extname(resolvedPath).toLowerCase()] ?? "application/octet-stream",
        "Cache-Control": "private, max-age=86400",
      },
    });
  } catch {
    return new Response("File not found.", { status: 404 });
  }
}
