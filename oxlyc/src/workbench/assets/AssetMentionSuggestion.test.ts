import { describe, expect, it } from 'vitest'
import { Schema } from '@tiptap/pm/model'
import { findSuggestionMatch } from '@tiptap/suggestion'
import { ASSET_MENTION_ALLOWED_PREFIXES } from './AssetMentionSuggestion'

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'text*' },
    text: {},
  },
})

function matchAtEnd(text: string) {
  const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text(text)])])
  return findSuggestionMatch({
    char: '@',
    allowSpaces: false,
    allowToIncludeChar: false,
    allowedPrefixes: ASSET_MENTION_ALLOWED_PREFIXES,
    startOfLine: false,
    $position: doc.resolve(text.length + 1),
  })
}

describe('@ 素材候选触发位置', () => {
  it.each(['@', '文字@', '句号。@', 'comma,@', 'SCENE CONTEXT@'])(
    '在“%s”末尾都能触发',
    (text) => expect(matchAtEnd(text)?.text).toBe('@'),
  )

  it('仍把 @ 后面的连续文字作为搜索词', () => {
    expect(matchAtEnd('镜头。@女主')).toMatchObject({ text: '@女主', query: '女主' })
  })
})
