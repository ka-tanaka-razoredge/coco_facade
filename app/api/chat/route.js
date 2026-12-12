import { readFile } from "node:fs/promises";
import path from "node:path";

import { NextResponse } from "next/server";

const backendUrl = process.env.AIAGENT_API_URL ?? "http://127.0.0.1:8616/ask";
const projectRoot = path.resolve(process.cwd(), "..", "coco_execs");
const generatedRoot = path.join(projectRoot, "generated");

function buildImageUrl(toolResult) {
  const imagePath = toolResult?.image;
  if (typeof imagePath !== "string" || imagePath.length === 0) {
    return null;
  }

  return `/api/generated?path=${encodeURIComponent(imagePath)}&t=${Date.now()}`;
}

async function ensureImageExists(toolResult) {
  const imagePath = toolResult?.image;
  if (typeof imagePath !== "string" || imagePath.length === 0) {
    return;
  }

  const resolvedPath = path.resolve(projectRoot, imagePath);
  if (!resolvedPath.startsWith(generatedRoot + path.sep) && resolvedPath !== generatedRoot) {
    throw new Error("Invalid image path returned from backend.");
  }

  await readFile(resolvedPath);
}

export async function POST(request) {
  let payload;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const query = typeof payload?.query === "string" ? payload.query.trim() : "";
  const requestId = typeof payload?.request_id === "string" ? payload.request_id : undefined;
  if (!query) {
    return NextResponse.json({ error: "query is required." }, { status: 400 });
  }

  try {
    const response = await fetch(backendUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, request_id: requestId }),
      cache: "no-store",
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return NextResponse.json(
        { error: data.detail ?? "AI Agent API request failed." },
        { status: response.status },
      );
    }

    await ensureImageExists(data.tool_result);

    return NextResponse.json({
      ...data,
      imageUrl: buildImageUrl(data.tool_result),
    });
  } catch (error) {
    return NextResponse.json(
      { error: `Unable to reach AI Agent API: ${error.message}` },
      { status: 502 },
    );
  }
}
