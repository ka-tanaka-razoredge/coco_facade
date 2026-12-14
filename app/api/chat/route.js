import { access, readFile } from "node:fs/promises";
import path from "node:path";

import { NextResponse } from "next/server";

const backendUrl = process.env.AIAGENT_API_URL ?? "http://127.0.0.1:8616/ask";
const projectRoot = path.resolve(process.cwd(), "..", "coco_execs");
const generatedRoot = path.join(projectRoot, "generated");
const toolImagesRoot = path.join(process.cwd(), "public", "images", "tools");
const TOOL_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"];
const SAFE_TOOL_NAME = /^[A-Za-z0-9_.-]+$/;

// public/images/tools/<tool名>.<拡張子> があれば、その URL を返す (無ければ null)
async function findToolImageUrl(name) {
  if (typeof name !== "string" || !SAFE_TOOL_NAME.test(name)) {
    return null;
  }
  for (const extension of TOOL_IMAGE_EXTENSIONS) {
    try {
      await access(path.join(toolImagesRoot, `${name}${extension}`));
      return `/images/tools/${name}${extension}`;
    } catch {
      // 次の拡張子を試す
    }
  }
  return null;
}

async function withToolCardImages(toolCards) {
  if (!Array.isArray(toolCards)) {
    return undefined;
  }
  return Promise.all(
    toolCards.map(async (card) => ({ ...card, imageUrl: await findToolImageUrl(card?.name) })),
  );
}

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
      agent_cards: await withToolCardImages(data.agent_cards),
      tool_cards: await withToolCardImages(data.tool_cards),
      descendant_cards: await withToolCardImages(data.descendant_cards),
    });
  } catch (error) {
    return NextResponse.json(
      { error: `Unable to reach AI Agent API: ${error.message}` },
      { status: 502 },
    );
  }
}
