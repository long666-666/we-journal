import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { researchLiteratureMiddleware } from '../server/researchLiterature.mjs'

const headers = { host:'127.0.0.1:4173', origin:'http://127.0.0.1:4173', 'content-type':'application/json' }
async function post(input, options={}) {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(input))]), {
    url:'/api/research/literature', method:'POST', headers, ...options,
  })
  const res = {
    setHeader() {}, writeHead(status) { this.status=status }, end(data) { this.data=JSON.parse(data) },
  }
  await researchLiteratureMiddleware(req,res,()=>{res.status=-1})
  return { status:res.status, ...res.data }
}
const work = {
  DOI:'10.12345/example.1', title:['Conversational Analysis of User Preference Extraction'], type:'journal-article',
  author:[{family:'Writer',given:'A'},{family:'Collaborator'}], issued:{'date-parts':[[2020]]},
  URL:'https://should-not-load.invalid/track', abstract:'Must not be copied to the writer.',
}
const response = items => Response.json({status:'ok',message:{items}})

test('literature lookup accepts only local, schema-checked public study terms before any external requests',async t=>{
  const requests = t.mock.method(globalThis,'fetch',async()=>response([]))
  const payload={query:'conversation analysis'}
  for(const invalid of [{...payload, contact:'Name'}, {...payload,messages:[]}, {query:[]}, null,
    ...['Alice Bob','conversation analysis jane','my personal friend','wxid_Fake','http://example.com',
      'query=other','12345','私聊','chat','a '.repeat(61)].map(query=>({query}))]){
    assert.equal((await post(invalid)).status,400)
  }
  assert.equal((await post(payload,{url:'/api/research/write'})).status,-1)
  assert.equal((await post(payload,{method:'GET'})).status,405)
  assert.equal((await post(payload,{headers:{...headers,origin:'https://other.invalid'}})).status,403)
  assert.equal((await post(payload,{headers:{...headers,'content-type':'text/plain'}})).status,415)
  assert.equal((await post({query:'x'.repeat(2000)})).status,413)
  assert.equal(requests.mock.callCount(),0)
})

test('relevant journal and proceedings records are deduplicated, ranked and linked only via registry DOI',async t=>{
  const candidates=[
    {...work,DOI:'10.12345/not-relevant',title:['Chromatography Analysis']},
    {...work,DOI:'10.12345/wrong',type:'book'},
    {...work,DOI:'10.12345/authors',author:[]},
    {...work,DOI:'10.12345/traversal/../test'},
    {...work,DOI:'10.12345/script',title:['<a>Personal Conversational Analysis of User Preference Extraction</a>']},
    {...work,DOI:'10.12345/retracted',title:['Retracted: Conversational Analysis of User Preference Extraction']},
    {...work,DOI:'10.12345/not-issued',issued:{}},
    {...work,DOI:'not-a-doi'},
    work,{...work,DOI:'10.12345/DUPLICATE-TITLE'}, {...work,DOI:'10.12345/EXAMPLE.1',title:['Alternative Conversational Analysis of Preference Extraction']},
    {...work,DOI:'10.12345/second',type:'proceedings-article',title:['Preference Analysis &amp; Extraction']},
    {...work,DOI:'10.12345/third',title:['Preference Extraction in Conversation']},
    {...work,DOI:'10.12345/fourth',title:['A Study of Preference Analysis in Interactive Dialogue Systems']},
  ]
  const requests=t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url.origin,'https://api.crossref.org')
    assert.equal(url.pathname,'/works')
    assert.equal(url.searchParams.get('query.title'),'conversational preference extraction analysis')
    assert.equal(options.redirect,'error')
    assert.ok(options.signal instanceof AbortSignal)
    assert.deepEqual(Object.keys(options.headers).sort(),['Accept','User-Agent'])
    return response(candidates)
  })
  const query = {query:'Conversational  preference-extraction analysis'}
  const [result,parallel]=await Promise.all([post(query),post(query)])
  assert.equal(result.status,200)
  assert.equal(result.references.length,3)
  // The two three-term papers tie, so the one covering conversation ranks first.
  assert.deepEqual(result.references.map(r=>r.url),['example.1','third','second'].map(id=>'https://doi.org/10.12345/'+id))
  assert.ok(result.references.every(r=>r.source==='crossref'&&r.title.includes('Writer et al. (2020)')&&r.note.includes('未核对全文')))
  assert.doesNotMatch(JSON.stringify(result),/should-not-load|copied|&amp;/)
  assert.deepEqual(parallel,result)
  assert.deepEqual(await post({query:query.query.toLowerCase()}),result)
  assert.equal(requests.mock.callCount(),1)
})

test('catalog search phrases are accepted and a lack of matching metadata never creates placeholder citations',async t=>{
  t.mock.method(globalThis,'fetch',async()=>response([]))
  for(const query of ['conversation closing sequences instant messaging',
    'interpersonal intimacy self disclosure perceived partner responsiveness',
    'communal relationships keeping track of needs exchange relationships',
    'conversational aspect based sentiment analysis opinion extraction',
    'lexical entrainment referring expressions dialogue conversational alignment',
    'topic segmentation in dialogue conversations']){
    assert.deepEqual(await post({query}),{status:200,references:[]})
  }
})

test('transport and size failures are bounded, do not expose response contents and are not cached',async t=>{
  const issue='private provider error'
  const responses = [new Response(issue,{status:429}),new Response(issue),new Response(issue,{headers:{'content-length':'999999'}}),
    new Response('x'.repeat(513000)),new DOMException(issue,'TimeoutError'),response([])]
  const requests=t.mock.method(globalThis,'fetch',async()=>{
    const item=responses.shift()
    if(item instanceof Error) throw item
    return item
  })
  for(const status of [502,502,502,502,504,200]){
    const data=await post({query:'social interaction'})
    assert.equal(data.status,status)
    assert.doesNotMatch(JSON.stringify(data),/private provider error/)
  }
  assert.equal(requests.mock.callCount(),6)
})

test('a temporary gateway or socket failure gets one retry under the same deadline',async t=>{
  const timeout=AbortSignal.timeout.bind(AbortSignal)
  const deadlines=t.mock.method(AbortSignal,'timeout',duration=>timeout(duration))
  const failures=[new Response('busy',{status:503}),response([work]),
    Object.assign(new TypeError('fetch failed'),{cause:{code:'ECONNRESET'}}),new Response('busy',{status:502}),
    new Response('busy',{status:503,headers:{'Retry-After':'60'}})]
  const requests=t.mock.method(globalThis,'fetch',async()=>{
    const item=failures.shift()
    if(item instanceof Error) throw item
    return item
  })
  const first=await post({query:'conversational preference'})
  assert.equal(first.status,200)
  assert.equal(first.references.length,1)
  assert.equal((await post({query:'conversational analysis'})).status,502)
  assert.equal((await post({query:'preference extraction'})).status,502)
  assert.equal(requests.mock.callCount(),5)
  assert.deepEqual(deadlines.mock.calls.map(c=>c.arguments[0]),[20000,20000,20000])
  for(const i of [0,2]) {
    const [url,opts]=requests.mock.calls[i].arguments
    const [next,options]=requests.mock.calls[i+1].arguments
    assert.equal(url.origin,'https://api.crossref.org')
    assert.equal(next.href,url.href)
    assert.equal(opts.signal,options.signal)
    assert.equal(options.redirect,'error')
  }
})
