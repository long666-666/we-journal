import type { Message } from './types'

const systemNotice = /^(?:你(?:已成功|已经|已)?添加了[^\n]+[,，]\s*(?:以上[是为]打招呼的消息|现在可以开始聊天了)|你已通过[^\n]+朋友验证[^\n]*(?:开始聊天|聊天了)|我通过了你的朋友验证请求[,，]\s*现在我们可以开始聊天了)[。.!！]?$/u
const withdrawNotice = /^(?:你撤回了(?:一条)?消息|["“][^"”\n]+["”]撤回了(?:一条)?消息)[。.!！]?$/u
const mediaOnly = /^[\[【](?:图片|图像|语音(?:消息|通话)?|视频(?:消息|通话)?|动画表情|表情(?:包)?|位置|应用消息|通话|小程序|名片|链接|文件|附件|聊天记录|合并转发|非文本消息|音乐|红包|转账|image|voice|video|emoji|file|attachment)[\]】]$/iu
const fillerOnly = /^(?:[嗯哦噢啊唔诶呃呵哈嘿]+|好(?:的|吧|啊|呀)?|行(?:的|吧|啊)?|对|是|收到|了解|知道了|明白了|可以|没事|ok+|okay|yep|yeah|lol|thx)$/iu

/** System notices remain in the archive and are ignored when computing interaction. */
export function isSystemMessage({ text }: Pick<Message, 'text'>) {
  const value = text.trim()
  return /^\s*<(?:sysmsg|revokemsg)\b/iu.test(value)
    || /^[\[【]系统(?:消息|提示)[\]】]/u.test(value)
    || systemNotice.test(value)
    || withdrawNotice.test(value)
}

/** Retain short replies and emoji as conversational context. */
export function hasChatText(message: Pick<Message,'text'>) {
  return !!message.text.trim() && !isSystemMessage(message) && !mediaOnly.test(message.text.trim())
}

/** Return whether a message can be a stand-alone excerpt or a source of keywords. */
export function isEditorialMessage(message: Pick<Message, 'text'>) {
  const text = message.text.normalize('NFKC').trim()
  if (isSystemMessage(message) || mediaOnly.test(text)) return false
  const words = text.replace(/https?:\/\/\S+/giu, ' ')
  const tokens = words.replace(/[\p{P}\p{S}\s]/gu, '')
  return /\p{L}/u.test(tokens) && !fillerOnly.test(tokens)
}
