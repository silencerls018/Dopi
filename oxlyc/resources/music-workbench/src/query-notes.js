/* global module */
// Older analysis responses may not include translations. Explain recognized
// musical terms locally without sending another model request.
function musicQueryNote(query, note) {
  if (typeof note === 'string' && /[\u4e00-\u9fff]/u.test(note)) return note
  if (!/[a-z]/i.test(String(query))) return ''
  const terms = {
    'hero entrance': '英雄登场', 'taiko drums': '太鼓', 'no vocals': '不要人声',
    'slow build': '缓慢推进', 'emotional piano': '抒情钢琴',
    epic: '史诗感', heroic: '英雄气质', orchestral: '管弦乐', orchestra: '管弦乐团',
    percussive: '突出打击乐', cinematic: '电影感', drums: '鼓点', strings: '弦乐',
    powerful: '有力量', tribal: '部落风格', rise: '逐渐高涨', triumphant: '凯旋感',
    brass: '铜管', percussion: '打击乐', piano: '钢琴', ambient: '氛围音乐',
    minimal: '极简', gentle: '轻柔', quiet: '安静', reunion: '重逢', emotional: '抒情',
    dark: '暗沉', tense: '紧张', suspense: '悬疑', dramatic: '戏剧感',
    uplifting: '振奋', warm: '温暖', soft: '柔和', slow: '缓慢', fast: '快速',
    instrumental: '纯音乐', electronic: '电子乐', acoustic: '原声乐器',
    build: '逐步推进', pulse: '脉冲节奏', energy: '能量感', adventure: '冒险感',
    'film score': '电影配乐', 'female vocal': '女声', 'wordless vocal': '无词人声',
    'solo instrument': '独奏乐器', 'long tone': '长音',
    folk: '民谣', female: '女声', male: '男声', humming: '哼唱', plucked: '拨弦',
    harp: '竖琴', cello: '大提琴', sparse: '稀疏', wordless: '无词', vocal: '人声',
    vocals: '人声', lullaby: '摇篮曲', drone: '持续音', ethereal: '空灵', airy: '轻盈通透',
    pads: '铺底音色', sacred: '神圣', choral: '合唱', texture: '音色层次', meditative: '冥想',
  }
  const tokens = String(query).toLowerCase().match(/[a-z]+/g) || []
  const notes = []
  for (let i = 0; i < tokens.length; i++) {
    const pair = `${tokens[i]} ${tokens[i + 1] || ''}`
    const value = terms[pair] || terms[tokens[i]]
    if (value && !notes.includes(value)) notes.push(value)
    if (terms[pair]) i++
  }
  return notes.length ? `关键词注解：${notes.join(' · ')}` : ''
}

if (typeof module !== 'undefined') module.exports = { musicQueryNote }
