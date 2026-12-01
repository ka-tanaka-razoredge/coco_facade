import { readFile } from "node:fs/promises";
import path from "node:path";

const projectRoot = path.resolve(process.cwd(), "..", "coco_execs");
const generatedRoot = path.join(projectRoot, "generated");

function detectContentType(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".jpg" || extension === ".jpeg") {
    return "image/jpeg";
  }
  if (extension === ".webp") {
    return "image/webp";
  }

  return "image/png";
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const relativePath = searchParams.get("path");

  if (!relativePath) {
    return new Response("path is required.", { status: 400 });
  }

  const resolvedPath = path.resolve(projectRoot, relativePath);
  if (!resolvedPath.startsWith(generatedRoot + path.sep) && resolvedPath !== generatedRoot) {
    return new Response("Invalid path.", { status: 400 });
  }

  try {
    const file = await readFile(resolvedPath);

    return new Response(file, {
      status: 200,
      headers: {
        "Content-Type": detectContentType(resolvedPath),
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Image not found.", { status: 404 });
  }
}
