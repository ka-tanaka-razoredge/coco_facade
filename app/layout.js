import "./globals.css";

export const metadata = {
  title: "AI Agent Chat",
  description: "ChatGPT-style interface for the AI Agent API on port 8616.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
