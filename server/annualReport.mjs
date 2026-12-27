import { failure, isLocalRequest, jsonBody, readModelSettings, reply, requestModel } from './modelConnection.mjs'

const path = '/api/annual/narrative'

function plain(value, limit = 800) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit) : ''
}

function parseContent(value) {
  const text = plain(value, 8_000)
  const fenced = text.match(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i)
  try {
    const parsed = JSON.parse(fenced?.[1] ?? text)
    if (parsed && typeof parsed.summary === 'string') return { summary: plain(parsed.summary, 1_200), findings: Array.isArray(parsed.findings) ? parsed.findings.map(item => plain(item, 180)).filter(Boolean).slice(0, 5) : [] }
  } catch { /* ask for a short plain fallback below */ }
  return { summary: text, findings: [] }
}

export async function annualReportMiddleware(req, res, next) {
  if (req.url?.split('?')[0] !== path) return next()
  if (!isLocalRequest(req)) return reply(res, 403, { error: '请在本机打开应用后分析。' })
  if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return reply(res, 405, { error: '请使用 POST 提交年度报告摘要任务。' }) }
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  try {
    const input = await jsonBody(req, 180_000, { contentType: '请以 JSON 提交年度报告材料。', limit: '年度报告材料过长，请减少候选片段。', json: '年度报告材料格式无效。' })
    const settings = await readModelSettings()
    if (!settings) throw failure(424, '请先在设置中配置文本模型 API。')
    const payload = {
      year: plain(input?.year, 4), stats: input?.stats && typeof input.stats === 'object' ? input.stats : {},
      topics: Array.isArray(input?.topics) ? input.topics.slice(0, 10) : [],
      contacts: Array.isArray(input?.contacts) ? input.contacts.slice(0, 8) : [],
      language: input?.language && typeof input.language === 'object' ? input.language : {},
      moments: Array.isArray(input?.moments) ? input.moments.slice(0, 6) : [],
      plans: Array.isArray(input?.plans) ? input.plans.slice(0, 6) : [],
    }
    const system = '你是 WeJourney 的年度论文编辑。根据已计算的统计和少量聊天片段，写一段 180—320 字的中文年度研究摘要，并给出最多 5 条具体发现。语气严肃、克制、像社会学论文，但允许有轻微幽默。只能使用材料中明确存在的数字、日期、姓名和事件。不要推断性格、性别、恋爱关系或现实生活，不要把统计关系写成感情结论。不要逐字复述聊天原文，不要提到“模型、提示词、选区、批次、AI分析”。返回 JSON，格式为 {"summary":"...","findings":["..."]}。材料没有支撑的内容写“证据不足”，不要凑数。'
    const response = await requestModel(settings, [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(payload) }], controller.signal, 90_000)
    if (!response.ok) { await response.body?.cancel().catch(() => {}); throw failure(response.status === 429 ? 429 : 502, response.status === 429 ? '模型请求达到上限，请稍后重试。' : '年度摘要模型请求失败，请检查设置后重试。') }
    const data = await response.json()
    const content = data?.choices?.[0]?.message?.content
    if (typeof content !== 'string' || !content.trim()) throw failure(502, '模型没有返回年度摘要。')
    const result = parseContent(content)
    if (!result.summary) throw failure(502, '年度摘要内容为空。')
    return reply(res, 200, result)
  } catch (error) {
    if (controller.signal.aborted) return
    return reply(res, Number.isInteger(error?.status) ? error.status : 503, { error: error?.message || '生成年度摘要失败，请稍后重试。' })
  }
}
