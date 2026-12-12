import { NextResponse } from "next/server";

const askUrl = process.env.AIAGENT_API_URL ?? "http://127.0.0.1:8616/ask";
const cancelUrl = process.env.AIAGENT_CANCEL_URL ?? askUrl.replace(/\/ask\/?$/, "/cancel");

export async function POST(request) {
  let payload;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const requestId = typeof payload?.request_id === "string" ? payload.request_id : "";
  if (!requestId) {
    return NextResponse.json({ error: "request_id is required." }, { status: 400 });
  }

  try {
    const response = await fetch(cancelUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ request_id: requestId }),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    return NextResponse.json(data, { status: response.status });
  } catch (error) {
    return NextResponse.json(
      { error: `Unable to reach AI Agent API: ${error.message}` },
      { status: 502 },
    );
  }
}
