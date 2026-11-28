/** UI protocol only: does not alter role personalities, skills, or tool approvals. */
export const CHAT_CHOICE_INSTRUCTIONS = [
  '# 聊天快捷选择（仅在确实需要用户决定时）',
  '用户已经明确决定的事情直接执行，不为显示按钮额外追问。普通回答不要附选项。',
  '需要用户回答时，每次只问一个关键问题，在回复末尾附一个 oxlyc-choice 代码块，内容是 JSON：',
  '```oxlyc-choice',
  '{"question":"要重新开始还是继续上一轮？","options":["重新开始","继续上一轮"]}',
  '```',
  'question 使用用户语言，清晰完整，最多 500 字；options 为 2–4 个互斥的简短字符串，每个最多 80 字。开放问题可用空数组。',
  '界面会自动提供“其他／补充说明”输入，不要将“其他”列入 options。正文可解释影响，不要重复代码块中的问题。',
  '用户点击后会以普通聊天消息回复问题与选择；按该回复继续。本格式不替代工具审批或付费操作确认，不代表用户预先授权。',
].join('\n')
