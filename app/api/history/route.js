import { NextResponse } from "next/server";

const historyUrl =
  process.env.MONGODB_ACCESSOR_HISTORY_URL ??
  "https://razor-edge.net/apis/mongodb-accessor/history";
const authorization = process.env.MONGODB_ACCESSOR_AUTHORIZATION;

function historyHeaders() {
  if (!authorization) {
    throw new Error("MONGODB_ACCESSOR_AUTHORIZATION must be set.");
  }

  return {
    Authorization: authorization,
    "Content-Type": "application/json",
  };
}

function toHistoryEntry(document) {
  return {
    id: document._id ?? document.id,
    title: document.title,
    startedAt: document.startedAt,
    updatedAt: document.updatedAt,
    messages: document.messages,
  };
}

function validateHistory(payload) {
  if (
    typeof payload?.title !== "string" ||
    typeof payload?.startedAt !== "string" ||
    typeof payload?.updatedAt !== "string" ||
    !Array.isArray(payload?.messages)
  ) {
    return null;
  }

  return {
    title: payload.title,
    startedAt: payload.startedAt,
    updatedAt: payload.updatedAt,
    messages: payload.messages,
  };
}

async function accessorRequest(url, options) {
  const response = await fetch(url, {
    ...options,
    headers: historyHeaders(),
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.detail ?? `History request failed (${response.status}).`);
  }

  return data;
}

export async function GET() {
  try {
    const documents = await accessorRequest(`${historyUrl}?skip=0&limit=100`, {
      method: "GET",
    });

    if (!Array.isArray(documents)) {
      throw new Error("History API returned an invalid response.");
    }

    return NextResponse.json(
      documents
        .map(toHistoryEntry)
        .filter((entry) => typeof entry.id === "string" && Array.isArray(entry.messages))
        .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt)),
    );
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 502 });
  }
}

export async function POST(request) {
  let payload;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const history = validateHistory(payload);
  if (!history) {
    return NextResponse.json({ error: "Invalid history payload." }, { status: 400 });
  }

  try {
    const url = typeof payload.id === "string" ? `${historyUrl}/${encodeURIComponent(payload.id)}` : historyUrl;
    const data = await accessorRequest(url, {
      method: typeof payload.id === "string" ? "PATCH" : "POST",
      body: JSON.stringify(history),
    });

    return NextResponse.json(toHistoryEntry(data));
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 502 });
  }
}
