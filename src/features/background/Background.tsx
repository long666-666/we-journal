import { useEffect, useRef, useState } from 'react'
import { ContactRound, X } from 'lucide-react'
import type { CharacterPair, GenderChoice, GenderSettings } from '../../domain/characterContext'
import type { Contact } from '../../domain/types'
import './background.css'

type BackgroundProps = {
  contact: Contact
  pair: CharacterPair
  choices: GenderSettings
  demo: boolean
  onSave: (choices: GenderSettings) => void
  onClose: () => void
}

export function BackgroundEditor({ contact, pair, choices, demo, onSave, onClose }: BackgroundProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(choices)
  const [error, setError] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} className="panel background-dialog" onClose={onClose} aria-labelledby="background-label">
    <form onSubmit={event => {
      event.preventDefault()
      try { onSave(draft); dialog.current?.close() }
      catch { setError('未能保存。请检查浏览器存储空间或访问权限。') }
    }}>
      <header><h2 id="background-label"><ContactRound size={22} />人物背景</h2>
        <button className="icon-button" type="button" aria-label="关闭人物背景" onClick={() => dialog.current?.close()}><X size={18} /></button>
      </header>
      <p>已从全部历史私聊中整理线索。手动选择会优先用于新日记和插画，重新导入后仍会保留。<a href={'#portraits/'+encodeURIComponent(contact.id)} target="_blank" rel="noopener">查看人物画像与共同记忆 ↗</a></p>
      {(['self', 'other'] as const).map(role => {
        const person = pair[role]
        const name = role === 'self' ? '我' : contact.name
        const selected = draft[role]
        const current = selected === '自动' ? person.gender : selected
        return <fieldset key={role}>
          <legend>{name}</legend>
          <div className="background-meta"><b>{current === '未确定' ? '性别未确定' : current + '性'}</b>
            <span>{selected === '自动' ? person.source : '手动设置'} · {role === 'self' ? '所有私聊共用' : '仅这位好友'}</span></div>
          <div role="group" aria-label={name + '的性别'} className="background-options">
            {(['自动', '男', '女', '未确定'] as GenderChoice[]).map(choice =>
              <button type="button" key={choice} aria-pressed={choice === selected}
                onClick={() => setDraft(previous => ({ ...previous, [role]: choice }))}>{choice}</button>)}
          </div>
          {!!person.details.length && <small>历史线索 · {person.details.join('、')}</small>}
        </fieldset>
      })}
      <p>{demo ? '演示档案与真实档案分开保存。' : ''}未确定时会要求模型用背影、局部或第一视角。新设置用于之后提交的配图，已提交的任务和已有图片保持原样。</p>
      {error && <p role="alert">{error}</p>}
      <footer><button className="button" type="button" onClick={() => dialog.current?.close()}>取消</button>
        <button className="button accent-button" type="submit">保存背景</button></footer>
    </form>
  </dialog>
}

export function BackgroundLibrary({ contacts, onOpen, demo }: { contacts: Contact[]; onOpen: (id: string) => void; demo: boolean }) {
  const [id, select] = useState('')
  const friends = contacts.filter(c => c.kind === 'private')
  const current = friends.find(person => person.id === id) ?? friends[0]
  return <section className="panel preferences-card background-library">
    <header className="preferences-card-header"><div><h2>人物背景</h2>
      <p>{demo ? '正在查看演示档案。' : ''}整理双方的性别和历史线索，供回忆册配图使用。选择好友可查看或纠正。</p></div></header>
    {current ? <div><select aria-label="选择背景档案" value={current.id} onChange={e => select(e.target.value)}>
      {friends.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <button className="button" onClick={() => onOpen(current.id)} type="button">查看人物背景</button></div>
      : <p>导入一段私聊后即可查看。</p>}
  </section>
}
