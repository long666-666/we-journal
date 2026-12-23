import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const site=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
after(()=>site.close())
const {default:PaperTheme,paperThemes,readPaperTheme}=await site.ssrLoadModule('/src/features/research/PaperTheme.tsx')
const {default:css}=await site.ssrLoadModule('/src/features/research/paper-themes.css?inline')

test('paper theme picker presents the six local samples and marks only its active edition',()=>{
  assert.deepEqual(paperThemes.map(t=>t.id),['love','classic','science','editorial','archive','gaming'])
  for(const theme of paperThemes){
    const html=renderToStaticMarkup(createElement(PaperTheme,{value:theme.id,onChange:()=>{}}))
    assert.ok(html.includes('主题 · '+theme.name))
    assert.equal((html.match(/aria-pressed="true"/g)??[]).length,1)
    assert.equal((html.match(/class="rp-theme-proof"/g)??[]).length,6)
    assert.match(html,new RegExp('class="rp-theme-'+theme.id+'" aria-pressed="true"'))
    const palette=css.match(new RegExp('\\.rp-theme-'+theme.id+'\\s*\\{([^}]+)\\}'))?.[1]
    for(const color of ['rose','blue','gold','ink','muted','faint','paper','tint']){
      assert.ok(palette?.includes('--rp-'+color+':'),theme.id+' / '+color)
    }
  }
  assert.doesNotMatch(css,/@import|url\(/)
})

test('unknown or unavailable local theme preferences fall back without exposing untrusted class names',()=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  let value='editorial'
  try{
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem(){return value}}})
    assert.equal(readPaperTheme(),'editorial')
    value='love unexpected'
    assert.equal(readPaperTheme(),'love')
    Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw Error('disabled')}})
    assert.equal(readPaperTheme(),'love')
  }finally{
    if(saved)Object.defineProperty(globalThis,'localStorage',saved)
    else delete globalThis.localStorage
  }
})
