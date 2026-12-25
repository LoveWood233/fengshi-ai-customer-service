// 只在扩展页面加载。浏览器本地保留地址与模型，密钥只在受信任的扩展会话中使用。
(() => {
  'use strict';
  const slot = 'translation-config-v1';
  const secret = 'translation-session-v1';
  // 预设只指定聊天地址，模型由用户从本次查询结果中选择。
  const providers = [
    {id:'openai', name:'OpenAI', endpoint:'https://api.openai.com/v1/chat/completions'},
    {id:'deepseek', name:'DeepSeek', endpoint:'https://api.deepseek.com/chat/completions'},
    {id:'glm', name:'智谱 GLM', endpoint:'https://open.bigmodel.cn/api/paas/v4/chat/completions'},
    {id:'gemini', name:'Google Gemini', endpoint:'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'},
    {id:'kimi', name:'Kimi（月之暗面）', endpoint:'https://api.moonshot.cn/v1/chat/completions'}
  ];
  const providerFor = address => providers.find(p=>p.endpoint === address.trim())?.id || 'custom';
  const changed = () => Error('翻译配置已变化，请检查设置后再试。');
  function pattern(endpoint) {
    const url = new URL(endpoint);
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1') return '';
    if (url.protocol !== 'https:' || !url.hostname || url.hostname.includes('*'))
      throw Error('请使用指定服务商的 HTTPS 地址。');
    return 'https://' + url.hostname + '/*';
  }
  async function read() {
    const values = await Promise.all([chrome.storage.local.get(slot), chrome.storage.session.get(secret)]);
    const meta = values[0][slot];
    if (!meta) return null;
    const current = values[1][secret];
    const bound = !!meta.id && typeof current?.key === 'string' && meta.id === current.id &&
      meta.endpoint === current.endpoint && meta.model === current.model;
    return {...meta,ready:bound,key:bound ? current.key : ''};
  }
  async function info() {
    const data = await read();
    if (!data) return null;
    const {id,endpoint,model} = data;
    const origin = pattern(endpoint);
    const ready = data.ready && (!origin || await chrome.permissions.contains({origins:[origin]}));
    return {id,endpoint,model,ready,host:new URL(endpoint).host};
  }
  async function revoke(old, keep = '') {
    if (!old) return;
    const origin = pattern(old.endpoint);
    if (origin && origin !== keep) await chrome.permissions.remove({origins:[origin]});
  }
  async function save(fields) {
    const {endpoint,model,key} = FSTranslator.validate(fields);
    const origin = pattern(endpoint);
    // 必须在「保存」点击处理函数内直接发起授权，只请求这个主机。
    if (origin && !await chrome.permissions.request({origins:[origin]}))
      throw Error('未获得此主机的访问权限，原设置保持不变。');
    const old = await read();
    const meta = {endpoint,model,id:crypto.randomUUID()};
    try {
      await chrome.storage.session.set({[secret]:{...meta,key}});
      try {
        await chrome.storage.local.set({[slot]:meta});
      } catch (err) {
        if (old?.ready) {
          const {ready,...previous} = old;
          await chrome.storage.session.set({[secret]:previous});
        } else await chrome.storage.session.remove(secret);
        throw err;
      }
    } catch {
      await revoke(meta,old && pattern(old.endpoint));
      throw Error('浏览器无法保存本次配置，请重试。');
    }
    await revoke(old,origin);
  }
  async function clear() {
    const old = await read();
    await chrome.storage.session.remove(secret);
    await chrome.storage.local.remove(slot);
    await revoke(old);
  }
  async function translate(id,text,source,target,signal) {
    const data = await read();
    if (!data?.ready || !id || id !== data.id) throw changed();
    const origin = pattern(data.endpoint);
    if (origin && !await chrome.permissions.contains({origins:[origin]}))
      throw Error('请在翻译设置中重新授权当前 API 主机。');
    const latest = await read();
    if (!latest?.ready || latest.id !== id) throw changed();
    signal.throwIfAborted();
    return FSTranslator.translate(data,text,source,target,signal);
  }
  function observe(onChange) {
    let version = 0;
    function update(changes,area) {
      if (changes && !(area === 'local' && changes[slot]) && !(area === 'session' && changes[secret])) return;
      const step = ++version;
      info().catch(()=>null).then(value=>{ if (step===version) onChange(value); });
    }
    chrome.storage.onChanged.addListener(update);
    update();
    return () => { version++; chrome.storage.onChanged.removeListener(update); };
  }
  function el(tag,cls,text) {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = text || '';
    return node;
  }
  // 列表查询和接口测试共用临时授权。离开设置时释放未保存的新增授权。
  async function releaseAccess(origin) {
    if (!origin) return;
    try {
      const saved = await read();
      if (!saved || pattern(saved.endpoint) !== origin)
        await chrome.permissions.remove({origins:[origin]});
    } catch { /* 扩展已卸载或权限已变化 */ }
  }
  async function allowAccess(origin,action) {
    if (!origin) return false;
    const grant = {origins:[origin]};
    const held = chrome.permissions.contains(grant);
    // 首次授权需要浏览器的用户手势，不能等异步检查完成后再申请。
    if (globalThis.navigator?.userActivation?.isActive === false) {
      if (await held) return false;
      throw Error('请点击「'+action+'」，授权访问该厂商。');
    }
    const [already,allowed] = await Promise.all([held,chrome.permissions.request(grant)]);
    if (!allowed) throw Error('未获得该主机的访问权限，请点击「'+action+'」重试。');
    return !already;
  }
  function open() {
    if (document.querySelector('dialog.api-settings')) return;
    const dialog = el('dialog','api-settings');
    dialog.setAttribute('aria-label','翻译设置');
    const head = el('div','line');
    const close = el('button','api-close','×');
    close.setAttribute('aria-label','关闭翻译设置');
    head.append(el('h2','','翻译设置'),close);
    const fields = el('div','api-fields');
    const vendorLabel = el('label','','大模型厂商');
    const vendor = el('select','api-vendor');
    for (const {id,name} of [...providers,{id:'custom',name:'自定义（兼容接口）'}]) {
      const option = el('option','',name);
      option.value = id;
      vendor.append(option);
    }
    vendor.value = 'custom';
    vendorLabel.append(vendor);
    fields.append(vendorLabel);
    function input(label,placeholder,type = 'text') {
      const wrap = el('label','',label);
      const field = el('input','');
      field.type = type;
      field.placeholder = placeholder;
      field.spellcheck = false;
      field.autocomplete = type === 'password' ? 'new-password' : 'off';
      field.autocapitalize = 'off';
      wrap.append(field);
      fields.append(wrap);
      return field;
    }
    const endpoint = input('完整 API 地址','https://…/v1/chat/completions','url');
    const token = input('API Key','输入密钥，本机 HTTP 可留空','password');
    const modelRow = el('div','line api-model-row');
    const modelLabel = el('label','','模型名称');
    const manual = el('button','api-manual','手动填写');
    const query = el('button','api-query','查询模型');
    modelRow.append(modelLabel,manual,query);
    const model = el('select','api-model');
    const modelText = el('input','api-model-text');
    model.id = 'api-model';
    modelText.id = 'api-model-text';
    modelText.type = 'text';
    modelText.autocomplete = 'off';
    modelText.spellcheck = false;
    modelText.placeholder = '输入已开通的模型 ID';
    const hint = el('p','api-model-hint');
    hint.setAttribute('role','status');
    fields.append(modelRow,model,modelText,hint);
    const testRow = el('div','line api-test-row');
    const test = el('button','api-test','测试接口');
    test.type = 'button';
    testRow.append(test,el('span','muted','用「你好」测试翻译，可能产生少量费用。'));
    const status = el('p','api-status');
    status.setAttribute('role','status');
    let custom = '', operation, temporaryGrant = '', attempted = false, manualMode = false;
    let available = new Set();
    function selectedModel() {
      return manualMode ? modelText.value.trim() : available.has(model.value) ? model.value : '';
    }
    function sync() {
      const loading = operation?.kind === 'list';
      const testing = operation?.kind === 'test';
      const hasKey = !!token.value.trim() || /^http:\/\/127\.0\.0\.1[:/]/.test(endpoint.value.trim());
      query.disabled = pending || !!operation || !hasKey || !endpoint.value.trim();
      query.textContent = loading ? '查询中…' : '查询模型';
      test.textContent = testing ? '测试中…' : '测试接口';
      test.setAttribute('aria-busy',String(testing));
      manual.disabled = pending;
      manual.textContent = manualMode ? '返回列表' : '手动填写';
      model.hidden = manualMode;
      model.disabled = pending || loading || !available.size;
      modelText.hidden = !manualMode;
      modelText.disabled = pending;
      modelLabel.htmlFor = manualMode ? modelText.id : model.id;
      test.disabled = apply.disabled = query.disabled || !selectedModel();
    }
    function showList(ids,placeholder) {
      available = new Set(ids);
      const first = el('option','',placeholder);
      first.value = '';
      first.disabled = true;
      model.replaceChildren(first);
      for (const id of available) {
        const option = el('option','',id);
        option.value = id;
        model.append(option);
      }
      model.value = '';
    }
    function stopOperation() {
      operation?.controller.abort();
      operation = null;
      status.textContent = '';
      status.className = 'api-status';
    }
    function resetModels() {
      stopOperation();
      attempted = manualMode = false;
      modelText.value = '';
      hint.textContent = '';
      showList([],'查询后请选择模型');
      sync();
    }
    function dropGrant() {
      void releaseAccess(temporaryGrant);
      temporaryGrant = '';
    }
    function resetKey() {
      dropGrant();
      token.value = '';
      token.placeholder = vendor.value === 'custom' ? '输入密钥，本机 HTTP 可留空' : '输入该厂商的 API Key';
      resetModels();
    }
    vendor.onchange = () => {
      if (providerFor(endpoint.value) === 'custom') custom = endpoint.value;
      endpoint.value = providers.find(p=>p.id === vendor.value)?.endpoint ?? custom;
      resetKey();
    };
    endpoint.oninput = () => {
      vendor.value = providerFor(endpoint.value);
      resetKey();
    };
    const privacy = el('p','api-note','查询和测试使用上方地址与密钥，不会保存配置或发送客户消息。点击「API 翻译」才会提交来信或草稿。');
    const actions = el('div','line');
    const remove = el('button','api-remove','清除配置');
    const apply = el('button','solid','保存并授权');
    actions.append(remove,apply);
    const summary = el('p','api-current','读取配置中…');
    dialog.append(head,summary,el('p','muted','核对地址后粘贴密钥，或输入后按回车、移出输入框，即可查询模型。'),
      fields,testRow,status,el('p','muted','密钥仅保留在本次浏览器会话中。重启浏览器或重载扩展后需重新填写。'),privacy,actions);
    let pending = false;
    function busy(state) {
      pending = state;
      for (const item of [remove,vendor,endpoint,token]) item.disabled = state;
      sync();
    }
    function showError(message) {
      status.textContent = message;
      status.className = 'api-status error';
    }
    async function request(kind) {
      const testing = kind === 'test';
      if (!dialog.open || pending || operation || (testing ? test : query).disabled) return;
      const task = operation = {kind,controller:new AbortController()};
      const {signal} = task.controller;
      const current = () => dialog.open && operation === task && !signal.aborted;
      status.textContent = '';
      if (!testing) {
        attempted = true;
        manualMode = false;
        hint.textContent = '';
        showList([],'正在查询模型…');
      }
      sync();
      try {
        const values = {endpoint:endpoint.value,key:token.value,model:selectedModel()};
        const config = testing ? FSTranslator.validate(values) : FSTranslator.modelRequest(values);
        const origin = pattern(config.endpoint);
        if (await allowAccess(origin,testing ? '测试接口' : '查询模型')) {
          if (!current()) {
            void releaseAccess(origin);
            return;
          }
          temporaryGrant = origin;
        }
        if (!current()) return;
        if (testing) {
          // 走实际翻译链路，只传固定样本和表单配置。不读取已保存的密钥或工作台文本。
          await FSTranslator.translate(config,'你好','zh','en',signal);
          if (!current()) return;
          status.className = 'api-status success';
          status.textContent = '测试成功，已收到模型回复。当前配置尚未保存。';
          return;
        }
        const ids = await FSTranslator.listModels(config,signal);
        if (!current()) return;
        showList(ids,ids.length ? '请选择模型' : '未找到可用模型');
        hint.textContent = ids.length ? '共 '+ids.length+' 个模型，请选择支持对话翻译的模型。' :
          '该接口未返回模型，可重试或手动填写。';
      } catch (err) {
        if (!current()) return;
        if (!testing) showList([],'查询失败，可重试');
        const message = err instanceof Error && /^[\u3400-\u9fff]/u.test(err.message) ? err.message : '';
        showError(testing ? '测试失败，'+(message || '请核对 API 地址、密钥、模型及浏览器授权。') :
          message || '无法查询模型，请点击「查询模型」重试或手动填写。');
      } finally {
        if (current()) {
          operation = null;
          sync();
        }
      }
    }
    const queryModels = () => request('list');
    query.onclick = queryModels;
    test.onclick = () => request('test');
    token.oninput = event => {
      resetModels();
      if (event?.inputType === 'insertFromPaste') return queryModels();
    };
    token.onkeydown = event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      if (!available.size) return queryModels();
    };
    token.onblur = event => {
      if (attempted || manualMode || [vendor,endpoint,manual,query,test,close,remove].includes(event?.relatedTarget)) return;
      return queryModels();
    };
    model.onchange = modelText.oninput = () => {
      stopOperation();
      sync();
    };
    manual.onclick = () => {
      stopOperation();
      manualMode = !manualMode;
      if (!available.size) showList([],'查询后请选择模型');
      hint.textContent = manualMode ? '请填写该账号已开通的对话模型 ID。' : '';
      sync();
    };
    async function load() {
      busy(true);
      try {
        const current = await info();
        if (!dialog.open) return;
        endpoint.value = current?.endpoint || '';
        vendor.value = providerFor(endpoint.value);
        resetKey();
        if (current?.ready) token.placeholder = '重新保存时需重填密钥';
        summary.textContent = !current ? '尚未配置翻译 API' :
          (current.ready ? '已配置 · ' : '待重新授权 · ') + current.host + ' · ' + current.model;
        remove.hidden = !current;
        busy(false);
      } catch {
        pending = false;
        showError('无法读取浏览器设置，请重载插件。');
      }
    }
    close.onclick = () => { if (!pending) dialog.close(); };
    dialog.oncancel = event => { if (pending) event.preventDefault(); };
    dialog.onclose = () => {
      stopOperation();
      dropGrant();
      token.value = '';
      dialog.remove();
    };
    async function run(action) {
      stopOperation();
      busy(true);
      try {
        await action();
        dialog.close();
      } catch (err) {
        busy(false);
        showError(err instanceof Error && /^[\u3400-\u9fff]/u.test(err.message) ?
          err.message : '配置未完成，请核对 API 地址、模型、密钥和浏览器授权。');
      }
    }
    apply.onclick = () => {
      if (!apply.disabled && selectedModel())
        return run(()=>save({endpoint:endpoint.value,model:selectedModel(),key:token.value}));
    };
    remove.onclick = () => run(clear);
    document.body.append(dialog);
    dialog.showModal();
    load();
  }
  globalThis.FSTranslation = Object.freeze({info,save,clear,observe,translate,open});
})();
