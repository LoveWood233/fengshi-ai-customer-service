// 发布前替换为已核实的工作台页面、DOM 选择器和企业网关，不要在这里放令牌或密钥。
globalThis.FS_SETTINGS = {
  gateway: null, // 企业服务器 HTTPS 来源，如 https://support.example.com
  history: false, // 接通 StaffService 后才打开
  workspaces: [
    {page: 'http://127.0.0.1:8767/desk.html', demo: true},
    {page: 'http://127.0.0.1:8767/embed.html', frame: 'http://127.0.0.1:8768/desk.html', demo: true}
  ],
  selectors: {
    root: '[data-session-id]', session: 'data-session-id', visitor: 'data-user-id',
    row: '[data-message-id]', message: 'data-message-id', text: '.message-text',
    customer: '[data-from="client"]', staff: '[data-from="staff"]', editor: '#editor'
  }
};
