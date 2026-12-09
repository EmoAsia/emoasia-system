/**
 * Đoạn cấu hình cho Claude Code / Claude Desktop (token điền sẵn nếu vừa tạo) — docs/MCP.md.
 * Claude Desktop dùng `mcp-remote` làm cầu nối; token để trong env (mcp-remote thay ${AUTH_HEADER}) để tránh lỗi dấu cách trong args trên Windows.
 */
export function configSnippets(url: string, token = "<token>") {
  return {
    claudeCode: `claude mcp add --transport http emoasia ${url} --header "Authorization: Bearer ${token}"`,
    claudeDesktop: JSON.stringify(
      {
        mcpServers: {
          emoasia: {
            command: "npx",
            args: ["-y", "mcp-remote", url, "--header", "Authorization:${AUTH_HEADER}"],
            env: { AUTH_HEADER: `Bearer ${token}` },
          },
        },
      },
      null,
      2,
    ),
  };
}
