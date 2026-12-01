import { stat } from "node:fs/promises";
import path from "node:path";

import { NextResponse } from "next/server";

const askUrl = process.env.AIAGENT_API_URL ?? "http://127.0.0.1:8616/ask";
const imageJobsUrl = askUrl.replace(/\/ask\/?$/, "/image_jobs");
const projectRoot = path.resolve(process.cwd(), "..", "coco_execs");
const generatedRoot = path.join(projectRoot, "generated");

export async function GET(request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f]{1,32}$/.test(id)) {
    return NextResponse.json({ error: "Invalid job id." }, { status: 400 });
  }

  try {
    const response = await fetch(`${imageJobsUrl}/${id}`, { cache: "no-store" });
    const job = await response.json().catch(() => ({}));

    if (!response.ok) {
      return NextResponse.json(
        { error: job.detail ?? "Image job request failed." },
        { status: response.status },
      );
    }

    if (job.state !== "done" || typeof job.image !== "string") {
      return NextResponse.json(job);
    }

    const resolvedPath = path.resolve(projectRoot, job.image);
    if (!resolvedPath.startsWith(generatedRoot + path.sep)) {
      return NextResponse.json({ ...job, state: "error", error: "Invalid image path." });
    }
    await stat(resolvedPath);

    return NextResponse.json({
      ...job,
      imageUrl: `/api/generated?path=${encodeURIComponent(job.image)}&t=${Date.now()}`,
    });
  } catch (error) {
    return NextResponse.json(
      { error: `Unable to reach AI Agent API: ${error.message}` },
      { status: 502 },
    );
  }
}
