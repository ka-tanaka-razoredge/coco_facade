import { NextResponse } from "next/server";

const askUrl = process.env.AIAGENT_API_URL ?? "http://127.0.0.1:8616/ask";
const confirmUrl = process.env.AIAGENT_CONFIRM_URL ?? askUrl.replace(/\/ask\/?$/, "/confirm");

export async function POST(request) {
  let payload;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const id = typeof payload?.id === "string" ? payload.id : "";
  if (!id || typeof payload?.approved !== "boolean") {
    return NextResponse.json({ error: "id and approved are required." }, { status: 400 });
  }

  try {
    const response = await fetch(confirmUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, approved: payload.approved }),
      cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return NextResponse.json(
        { error: data.detail ?? "AI Agent API request failed." },
        { status: response.status },
      );
    }

    return NextResponse.json(data);
  } catch (error) {
    return NextResponse.json(
      { error: `Unable to reach AI Agent API: ${error.message}` },
      { status: 502 },
    );
  }
}
