export type Contact = {
  id: string
  name: string
  kind: 'private' | 'group'
  avatar?: string
  affinity?: number
  portrait?: string
}

export type Message = {
  id: string
  contactId: string
  sender: 'self' | 'other'
  senderName?: string
  text: string
  at: string
}

export type Archive = {
  contacts: Contact[]
  messages: Message[]
}
