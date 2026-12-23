import { failure, isLocalRequest, jsonBody, reply } from './modelConnection.mjs'
import { setTimeout as delay } from 'node:timers/promises'

// Crossref receives only a normalized topic made from public research terms.
// An English-only regex by itself would still accept names and pasted chats.
const terms = new Set((
  'a an and as at by for from in into of on or the to with between during over through ' +
  'academic accounts action actions activity activities adaptation affect affective affiliation affinity agreement alignment analysis annotation ' +
  'approach approaches argument aspect aspects association associations attachment attention attitude attitudes automatic background based ' +
  'behavior behaviors behavioral behaviour behaviours behavioural benchmark bonding boundaries boundary building ' +
  'category categories change changes changing choice choices classification close closeness closing closings cognition cognitive collaboration ' +
  'commitment commitments common communal communication communications community comparison comparative computer conflict conflicts connection ' +
  'content context contextual conversation conversations conversational coordination corpus counterexample cross cultural daily data day decision decisions ' +
  'detection development digital dialogue dialogues dialog dialogs discourse disclosure disclosures disagreement distance dyad dyads dyadic dynamics ' +
  'eating elicitation emotion emotions emotional empathy engagement entrainment episodes evaluation evidence exchange exchanges experience experiences ' +
  'explicit expression expressions extraction family feedback fine food friendship friendships frequency fulfillment giving goal goals grain grained ' +
  'gratitude group groups grounding habits habit help helping human humor humour hypothetical identity implicit impression individual influence ' +
  'information initiation initiative instant intention intentions interaction interactions interactive interest interests internet interpersonal ' +
  'interpretation intimacy intimate invitation invitations jokes joking keeping knowledge language lexical liking linguistic listening long longitudinal ' +
  'maintaining maintenance mediated memory message messages messaging method methods mining mobile model models motivation multi mutual naming natural needs ' +
  'negative network networks nonverbal norms observable observation observations online opinion opinions partner partners patterns pattern perceived ' +
  'personal personality planning plans positive preference preferences process processing promise promises psychological psychology qualitative quantitative ' +
  'question questions recognition recommendation recommendations reciprocity reciprocal reference references referring relation relations relational relationship ' +
  'relationships reply replies repeated repetition representation research resolution response responses responsiveness reuse romantic routine routines ' +
  'satisfaction segmentation self semantic sentiment sentiments sequence sequences sequential sharing signals social socio spoken studies study style styles ' +
  'support supportive survey synchrony temporal term text texts textual texting time timing topic topics track tracking trust turn turns taking ' +
  'understanding use user users utterance utterances verbal wellbeing well being written chat chats ' +
  'motives reassurance regulation advice apology apologies counterfactual indirect direct politeness negotiation narratives narrative ' +
  'avoidance uncertainty reduction spontaneous care caring prosocial generosity gifts gift payment payments offline ' +
  'entertainment games gaming reading book books music movie movies travel leisure scheduling procrastination action recall event events history ' +
  'storytelling talk multiplayer competitive cooperation cooperative team teams player players teamwork ranked play coordination ' +
  'play playful playfulness joking verbal incongruity irony exaggeration banter teasing self regulation control habits motivation reward gratification delay tastes appetite consumption emotional resemblance similarity traits features comparison thematic analysis ' +
  'delays delay latency goodnight farewell greetings greeting bedtime sleep night late circadian rhythm rhythms duration prediction ' +
  'pragmatic pragmatics metaphor metaphors nickname nicknames teasing laughter emoji emojis media memes meme stickers code switch switching ' +
  'benchmarking retrieval making intent stability dimensions indicators strategies framework mixed performance ' +
  'nlp absa llm llms multilingual computational linguistics tagging parsing asynchronous chinese english inference mining cues'
).split(/\s+/))
const stop = new Set('a an and as at by for from in into of on or the to with between during over through based'.split(' '))
const memory = new Map()
const inflight = new Map()
const maxBytes = 512_000
const lookupTimeout = 20_000
const transientCodes = new Set(['ECONNRESET','ETIMEDOUT','EAI_AGAIN','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT'])

function parseQuery(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 1 ||
      typeof input.query !== 'string' || !/^[a-z][a-z -]{2,119}$/i.test(input.query)) {
    throw failure(400, '文献请求只接受 3–120 个字符的英文研究词组。')
  }
  const tokens = input.query.toLowerCase().split(/[ -]+/).filter(Boolean)
  if (!tokens.every(t => terms.has(t)) || keywords(tokens.join(' ')).size < 2) {
    throw failure(400, '请使用通用英文学术词组，不要包含人名、账号或聊天内容。未向外部提交。')
  }
  return tokens.join(' ')
}

function keywords(text) {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? []
  return new Set(words.filter(w => !stop.has(w)).map(w =>
    w.replace(/(conversation|interaction|relation)al$/, '$1').replace(/([^s])s$/, '$1')))
}

function field(value, max) {
  if (typeof value !== 'string') return ''
  const s = value.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/\s+/g, ' ').trim()
  return !s || s.length > max || /[<>\u0000-\u001f\u007f]|https?:|www\.|javascript:|@/i.test(s) ? '' : s
}

function selectPapers(query, items) {
  const requested = keywords(query)
  const [topic] = requested
  const papers = []
  for (const work of items) {
    if (!['journal-article', 'proceedings-article'].includes(work?.type)) continue
    const name = Array.isArray(work.title) && field(work.title[0], 350)
    const year = work.issued?.['date-parts']?.[0]?.[0]
    const author = Array.isArray(work.author) && field(work.author[0]?.family, 80)
    const doi = field(work.DOI, 220).toLowerCase()
    // The record returned by Crossref is the DOI source. Ignore all embedded
    // URLs; only the DOI resolver may be linked in a shared paper.
    if (!name || !author || !Number.isInteger(year) || year < 1600 || year > new Date().getUTCFullYear() ||
        !/^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i.test(doi) || doi.split('/').some(p => !p || p === '..' || p === '.') ||
        /\b(retracted|retraction|corrigendum|erratum|withdrawn)\b/i.test(name)) continue
    const titleWords = keywords(name)
    const matches = [...requested].filter(w => titleWords.has(w)).length
    if (matches < Math.max(2, Math.ceil(requested.size * .5))) continue
    if (['gaming','multiplayer','game','esport'].includes(topic) &&
      !['gaming','game','multiplayer','esport'].some(term => titleWords.has(term))) continue
    const title = author + (work.author.length > 1 ? ' et al.' : '') + ' (' + year + '). ' + name
    const reference = { title, url: 'https://doi.org/' + doi, source: 'crossref',
      note: 'Crossref 题录与检索主题相关。仅核对题名、作者、年份及 DOI，未核对全文或研究结论。' }
    papers.push({ matches, onTopic: titleWords.has(topic), name: name.toLowerCase(), reference })
  }
  // For equal overlap, favor the leading topic (e.g. conversational vs.
  // generic sentiment analysis). Otherwise keep Crossref's relevance order.
  papers.sort((a,b) => b.matches - a.matches || Number(b.onTopic) - Number(a.onTopic))
  const selected = []
  const seen = new Set()
  for (const { name, reference } of papers) {
    if (seen.has(name) || seen.has(reference.url)) continue
    selected.push(reference)
    seen.add(name)
    seen.add(reference.url)
    if (selected.length === 3) break
  }
  return selected
}

async function fetchWorks(url, signal) {
  // Share one deadline across both attempts and the response body. Never
  // retry rate limits, rejected queries, redirects or invalid metadata.
  const options = {
    headers: { Accept: 'application/json', 'User-Agent': 'wejourney/1.0 (scholarly metadata lookup)' },
    signal, redirect: 'error',
  }
  try {
    const response = await fetch(url, options)
    if (![502,503,504].includes(response.status) || response.headers.has('retry-after')) return response
    await response.body?.cancel()
  } catch (error) {
    if (!transientCodes.has(error?.cause?.code)) throw error
  }
  await delay(300, undefined, { signal }).catch(error => { signal.throwIfAborted(); throw error })
  return fetch(url, options)
}

async function search(query) {
  const url = new URL('https://api.crossref.org/works')
  url.search = new URLSearchParams({
    'query.title': query, filter: 'type:journal-article,type:proceedings-article',
    rows: '12', select: 'DOI,title,author,issued,type',
  })
  const response = await fetchWorks(url, AbortSignal.timeout(lookupTimeout))
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw failure(502, response.status === 429 ? 'Crossref 请求过多，请稍后再试。' : 'Crossref 未返回可用题录。')
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.byteLength
    if (bytes > maxBytes) throw failure(502, 'Crossref 响应过大，已停止读取。')
    chunks.push(chunk)
  }
  const result = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (result?.status !== 'ok' || !Array.isArray(result.message?.items)) throw failure(502, 'Crossref 返回的题录格式无效。')
  return selectPapers(query, result.message.items)
}

async function referencesFor(query) {
  const cached = memory.get(query)
  if (cached && cached.until > Date.now()) return cached.references
  if (inflight.has(query)) return inflight.get(query)
  const job = search(query).then(references => {
    if (memory.size >= 64) memory.delete(memory.keys().next().value)
    memory.set(query,{ references, until: Date.now() + 24 * 60 * 60 * 1000 })
    return references
  }).finally(() => inflight.delete(query))
  inflight.set(query, job)
  return job
}

export async function researchLiteratureMiddleware(req, res, next) {
  if (req.url?.split('?')[0] !== '/api/research/literature') return next()
  if (!isLocalRequest(req)) return reply(res, 403, { error: '请从本机应用查询文献。' })
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST')
    return reply(res, 405, { error: '请以 POST 提交文献检索词。' })
  }
  try {
    const query = parseQuery(await jsonBody(req, 1024, {
      contentType: '请以 JSON 提交检索词。', limit: '文献请求过大。', json: '文献请求格式无效。',
    }))
    return reply(res, 200, { references: await referencesFor(query) })
  } catch (error) {
    if (Number.isInteger(error.status)) return reply(res, error.status, { error: error.message })
    if (error.name === 'TimeoutError') return reply(res, 504, { error: 'Crossref 检索超时，本次未获取在线题录。' })
    return reply(res, 502, { error: '无法读取 Crossref 题录，请检查网络或稍后重试。' })
  }
}
