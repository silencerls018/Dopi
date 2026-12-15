import { describe, expect, it } from 'vitest'
import { canvasToolReply } from './canvasToolReply'

describe('canvas tool reply presentation', () => {
  const call = '<｜｜DSML｜｜calls><｜｜DSML｜｜invoke name="tool_search"><｜｜DSML｜｜parameter name="query" string="true">oxlyc_read_chat_attachment</｜｜DSML｜｜parameter></｜｜DSML｜｜invoke></｜｜DSML｜｜calls>'
  const sceneSearch = '<tool_search> <query>oxlyc_scene_canvas</query> </tool_search>'
  const nodeSearch = '<tool_search> <query>oxlyc_create_video_node oxlyc_add_nodes</query> </tool_search>'
  const searches = sceneSearch + '\n' + nodeSearch

  it('hides a pair of serialized scene and node searches even if the assistant already wrote a progress note', () => {
    expect(canvasToolReply(searches)).toEqual({ text: '', unfinished: true })
    expect(canvasToolReply('剧本已读取。\n' + searches)).toEqual({ text: '剧本已读取。\n', unfinished: true })
    expect(canvasToolReply(sceneSearch + '\n第一场在冰场。\n' + nodeSearch)).toEqual({ text: '\n第一场在冰场。\n', unfinished: true })
    expect(canvasToolReply(searches + '\n第一场在冰场。')).toEqual({ text: '\n第一场在冰场。', unfinished: false })
    for (let length = 1; length <= searches.length; length++) {
      expect(canvasToolReply(searches.slice(0, length), true).text).toBe('')
    }
  })

  it('suppresses streamed tool descriptions while preserving mentions in a sentence or code example', () => {
    const description = '<tool_describe><name>oxlyc_scene_canvas</name></tool_describe>'
    for (const request of [description, '<tool_describe name="oxlyc_scene_canvas"/>']) {
      for (let length = 1; length <= request.length; length++) {
        expect(canvasToolReply(request.slice(0, length), true).text).toBe('')
      }
      expect(canvasToolReply(request)).toEqual({ text: '', unfinished: true })
    }
    for (const text of ['可以查看 <tool_describe> 的用法。', '> ' + description, '`' + description + '`']) {
      expect(canvasToolReply(text)).toEqual({ text, unfinished: false })
    }
  })

  it('handles other XML tool wrappers, arguments, and interrupted protocol output', () => {
    const wrapped = '<tool_calls><tool_call>{"name":"oxlyc_add_nodes","arguments":{}}</tool_call></tool_calls>'
    for (const content of [wrapped, '<tool_call name="oxlyc_add_nodes"/>', '<function_calls><invoke name="ignored"/></function_calls>', '<tool_search>\n<query>oxlyc_scene', '<tool_sear']) {
      expect(canvasToolReply(content)).toEqual({ text: '', unfinished: true })
    }
    for (let length = 1; length <= wrapped.length; length++) {
      expect(canvasToolReply(wrapped.slice(0, length), true).text).toBe('')
    }
  })

  it('keeps markup examples and the surrounding explanation', () => {
    for (const content of ['普通的 <query>标签</query>', '这里提到了 <tool_search> 标签。', '该标签是 <tool_search>', '这是 `' + sceneSearch + '`', '> ' + sceneSearch, '    ' + nodeSearch, '~~~xml\n' + searches + '\n~~~']) {
      expect(canvasToolReply(content)).toEqual({ text: content, unfinished: false })
    }
    const before = '文档里用了 <tool_search> 这个元素。\n'
    expect(canvasToolReply(before + searches)).toEqual({ text: before, unfinished: true })
  })
  it('hides the historical DeepSeek attachment request and marks the missing reply', () => {
    expect(canvasToolReply(call)).toEqual({text:'',unfinished:true})
    expect(canvasToolReply('我先看剧本。\n' + call)).toEqual({text:'我先看剧本。\n',unfinished:true})
    expect(canvasToolReply(call + '\n剧本读完了。')).toEqual({text:'\n剧本读完了。',unfinished:false})
    expect(canvasToolReply('< | | DSML | | function_calls >\n< | | DSML | | invoke name="tool_search">')).toEqual({text:'',unfinished:true})
  })
  it('does not show the protocol as deltas arrive one character at a time', () => {
    for (let n = 1; n <= call.length; n++) expect(canvasToolReply(call.slice(0,n),true).text).toBe('')
    expect(canvasToolReply('价格 < 10')).toEqual({text:'价格 < 10',unfinished:false})
  })
  it('preserves fenced examples, inline code and quoted material', () => {
    const fence = '~~~xml\n' + call + '\n~~~'
    for (const content of [fence,'这里是 `'+call+'` 的例子。','> ' + call,'    ' + call]) {
      expect(canvasToolReply(content)).toEqual({text:content,unfinished:false})
    }
    expect(canvasToolReply(fence + '\n' + call).text).toBe(fence + '\n')
  })
})
