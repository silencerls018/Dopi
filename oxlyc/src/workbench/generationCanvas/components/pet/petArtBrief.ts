import { letters, type PetText } from './petLetters'
import type { Drawing } from './petPost'

// The same two variants as PetKeepsakeArt. Supply the visual details even
// to text-only writers, without sending the canvas or the rest of the book.
type Illustration = { title: PetText; invite: PetText; scene: PetText }
const art: Record<Drawing['kind'], readonly [Illustration, Illustration]> = {
  garden: [{
    title: ['借来的星星', 'A Borrowed Star'],
    invite: ['把星光照亮的小路也画进去，好吗？', 'Shall we paint the path in the starlight?'],
    scene: [
      '雏菊草坡上，一朵粉色小花歪着金黄的笑脸。右上方的花瓣别着一颗金星，初亮的星光落在两片绿叶和回家的小路上。左侧有只淡紫蝴蝶。',
      'On a slope dotted with daisies, a pink flower tilts its smiling yellow face. A golden star pinned to its upper right petal casts its first glow on two green leaves and the path home. A lilac butterfly hovers to the left.',
    ],
  }, {
    title: ['蝴蝶结姐妹', 'Ribbon Sisters'],
    invite: ['要不要画张大画，让丝带飘起来？', 'Shall we paint the ribbon in the breeze?'],
    scene: [
      '草地中央，一朵粉色小花露出金黄的笑脸，右上方花瓣系着淡紫蝴蝶结，结心嵌一粒粉珠。微风吹得花茎轻弯，左边的小蝴蝶和脚边的雏菊也跟着点头。',
      'In a meadow, a smiling pink flower with a golden center wears a lilac bow with a pink bead on its upper right petal. A breeze bends its stem. A butterfly to the left and daisies at its feet bob along.',
    ],
  }],
  bunny: [{
    title: ['兔导开拍啦', 'Bunny Calls Action'],
    invite: ['要给兔导画一张开机照吗？', 'Shall we paint Bunny’s first day on set?'],
    scene: [
      '杏色暖光里，一只粉耳白兔正面朝向镜头，紫色棒球帽上缀着金星。左耳刚竖起，两只小爪抱紧蓝灰色场记板，黑白斜纹拍板正要合上。左边飘着一颗粉色小心。',
      'In warm apricot light a white bunny with pink ears faces us in a purple cap with a gold star. Its left ear just perked up. Both paws grip a slate-blue clapperboard as the striped top bar swings shut. A small pink heart floats to the left.',
    ],
  }, {
    title: ['纸飞机邮差', 'Paper Plane Post'],
    invite: ['一起画下它送第一封信的样子吗？', 'Shall we paint that very first delivery?'],
    scene: [
      '长耳白兔从淡紫色纸飞机里探出头，两只前爪扒着折边。白色机翼亮着柔光，机头斜向右上方，一道打着卷的细细航迹留在身后，像带来了一声轻吻。',
      'A white bunny with long ears peeks over the folds of a lilac paper plane, gripping the edge with both paws. Its ivory wing catches the light as the nose tips up to the right. A fine looping trail behind it suggests a kiss in flight.',
    ],
  }],
  sky: [{
    title: ['云鲸的小雨', 'A Cloud Whale’s Shower'],
    invite: ['把这场小小的雨画大一点，好吗？', 'Shall we paint the whole tiny rain shower?'],
    scene: [
      '一只由蓬松白云组成的小鲸鱼在浅蓝天空里微笑，蓝色尾鳍向右翘起。两股小水花在头顶散成晶亮雨珠，身后是粉、黄、薄荷绿三色的彩虹。',
      'A smiling whale made of fluffy white clouds floats in a pale blue sky, its blue tail curling up on the right. Two little spouts scatter into sparkling raindrops in front of a pink, yellow and mint rainbow.',
    ],
  }, {
    title: ['多出来的云兔', 'One Extra Cloud Bunny'],
    invite: ['想把云兔兔藏进一整片天空吗？', 'Shall we paint a whole sky for Cloud Bunny?'],
    scene: [
      '一团奶白色的云长出一对粉芯长耳朵，圆圆的兔脸藏在云里，脸颊带粉。它从几朵小云间悄悄探头，背后露出一道粉、黄、薄荷绿的彩虹。',
      'A creamy white cloud sprouts two long ears with pink centers. A round, rosy bunny face peeks out between smaller clouds, with a pastel rainbow of pink, yellow and mint behind it.',
    ],
  }],
  studio: [{
    title: ['给你留盏灯', 'A Light Left On'],
    invite: ['把窗子里的暖光画出来，好吗？', 'Shall we paint that warm window glow?'],
    scene: [
      '暮色笼罩着雏菊草坡。奶油色小屋有珊瑚红尖顶和薄荷绿拱门，右侧四格窗正透出蜂蜜色灯光。屋旁亮起一颗星，烟囱上方浮着一颗粉色的心。',
      'Dusk settles on a meadow of daisies. A cream cottage has a coral gable, a mint arched door and a four-pane window on the right glowing with honey light. A star appears beside the house and a pink heart floats above its chimney.',
    ],
  }, {
    title: ['花藤窗边', 'By the Flower Window'],
    invite: ['要不要把窗前的每朵小花都画上？', 'Can we paint every bloom by the window?'],
    scene: [
      '雏菊草地上是珊瑚红屋顶、薄荷绿拱门的奶油色小屋。右边的浅蓝四格窗被开粉花的绿藤环抱，藤叶间特意留出一条能向外张望的小缝，烟囱上方浮着粉心。',
      'A cream cottage with a coral roof and mint arched door sits among daisies. Pink blossoms and green vines curl around a pale blue four-pane window on the right, leaving a tiny gap to peek through. A pink heart floats above the chimney.',
    ],
  }],
  dream: [{
    title: ['月亮秋千', 'Moonlight Swing'],
    invite: ['把秋千荡到月亮旁边，画下来吗？', 'Shall we paint the swing up by the moon?'],
    scene: [
      '淡紫夜空里，两根长绳牵着一架木秋千。金黄的弯月坐在秋千上，一只闭眼的白兔倚着月牙睡熟了。秋千轻轻荡过粉白的云尖，远处透出第一线晨光。',
      'In a lavender night sky two long ropes suspend a wooden swing. A golden crescent moon sits on the seat with a white bunny sleeping against its curve. They drift just above blush clouds as the first glimmer of dawn appears.',
    ],
  }, {
    title: ['捞星星的小船', 'Starfishing'],
    invite: ['给小船画一整条星河，好不好？', 'Shall we paint a river of stars for the boat?'],
    scene: [
      '一颗笑眯眯的金色五角星坐在粉红色小帆船里。右侧的奶白三角帆鼓起，船底漾开浅蓝波纹。远处粉云和零星的金光映在淡紫色水面上。',
      'A smiling golden star rides in a little pink sailboat. Its ivory triangular sail billows on the right and pale blue ripples spread beneath the hull. Distant pink clouds and tiny points of gold reflect in lavender water.',
    ],
  }],
  berry: [{
    title: ['大块的归你', 'The Bigger Slice'],
    invite: ['要把这块蛋糕画得比脸还大吗？', 'Can we paint a slice bigger than my face?'],
    scene: [
      '粉色格布上，一只淡蓝瓷盘托着圆圆的金色海绵蛋糕。草莓夹心露出一道粉线，雪白奶油沿边缘垂下，顶上三颗红草莓挤在一起。带腮红的小笑脸正朝向你。',
      'On pink gingham, a pale blue plate holds a round golden sponge cake with a stripe of strawberry filling. White cream drips over its smiling, rosy face. Three ripe strawberries nestle together on top.',
    ],
  }, {
    title: ['草莓牛奶碰杯', 'Strawberry Cheers'],
    invite: ['把碰杯那一秒画下来，好不好？', 'Shall we paint the moment our glasses touch?'],
    scene: [
      '粉色格布上恰好两杯草莓牛奶相向轻碰，左边一杯闭眼笑，右边一杯睁眼笑。每杯都别着一颗草莓，插着蓝白条纹吸管，两只杯子中间浮起一颗小红心。',
      'Exactly two glasses of strawberry milk tilt together in a toast on pink gingham. The left one smiles with eyes closed, the right one with eyes open. Each has a berry on its rim and a blue striped straw. A tiny red heart rises between them.',
    ],
  }],
  lantern: [{
    title: ['咱们三个的星光', 'One Star for Three'],
    invite: ['一起把兔兔的灯光画进夜色里吗？', 'Shall we paint Bunny’s starlit walk?'],
    scene: [
      '紫蓝色的夜空左边挂着一弯金月。花圃里，系玫红围巾的白兔站在画面偏左，提着右侧的橘色星星灯。小星星笑弯了眼，暖光在脚边铺成一个小小的圆，照亮几朵雏菊。',
      'A golden crescent hangs on the left in a violet-blue night sky. Just left of center, a white bunny in a rosy red scarf carries a smiling orange star lantern on the right. Its warm pool of light catches a few daisies at the bunny’s feet.',
    ],
  }, {
    title: ['哄雏菊睡觉', 'A Lullaby for Daisies'],
    invite: ['想把花灯下的雏菊画成大插画吗？', 'Shall we paint the daisies in the lantern glow?'],
    scene: [
      '金色弯月悬在紫蓝夜空的左边。系玫红围巾的白兔走在花圃里，身子略偏左，右侧提着一盏粉色花朵灯。花心露出笑脸，花瓣透出的柔光落在刚刚抬起头的小雏菊上。',
      'A golden crescent hangs on the left in a violet-blue sky. A white bunny in a rosy red scarf walks through the garden just left of center, carrying a pink flower lantern on the right. Light filters through the petals around its smiling face onto daisies just lifting their heads.',
    ],
  }],
  seaside: [{
    title: ['副歌留给你', 'The Chorus Is Yours'],
    invite: ['一起把贝壳里的海画出来吗？', 'Can we paint the sea inside the shell?'],
    scene: [
      '白云和金色太阳下，碧蓝海水轻拍金色沙滩。白兔穿着蓝色水手领，胸前系红领结，把一枚珊瑚粉扇贝举到画面右侧的长耳朵旁，正专心听贝壳里的歌。',
      'Under white clouds and a golden sun, turquoise waves lap at golden sand. A white bunny in a blue sailor collar and red bow tie holds a coral-pink scallop shell to the long ear on the right, listening closely to the song inside.',
    ],
  }, {
    title: ['游上天的小鱼', 'A Fish Swims Skyward'],
    invite: ['给小鱼画一片更大的天空，好吗？', 'Shall we paint a bigger sky for our fish?'],
    scene: [
      '金色沙滩上，穿蓝色水手领、系红领结的白兔正放风筝。一根细线从兔爪牵到右边空中的红色小鱼风筝，鱼尾迎风摆动。背后是碧蓝海水、白云和金色太阳。',
      'On golden sand, a white bunny in a blue sailor collar and red bow tie flies a red fish kite. A fine string leads from its paw to the kite on the right, tail fluttering above turquoise water under white clouds and a golden sun.',
    ],
  }],
  picnic: [{
    title: ['舍不得的半厘米', 'Just a Whisker'],
    invite: ['把兔兔舍不得松手的样子画下来吗？', 'Shall we paint that reluctant little paw?'],
    scene: [
      '阳光下的草地上铺着红白格野餐布。左边是白兔，右边是戴淡紫蝴蝶结的粉色小花。两份胡萝卜三明治摆在浅蓝色瓷盘里，橘色的胡萝卜露出面包边，兔爪还舍不得松开。',
      'On a red and white gingham blanket in a sunny meadow, a white bunny on the left shares two carrot sandwiches on a pale blue plate with a pink flower wearing a lilac bow on the right. Orange carrot peeks out from the bread. One little paw still lingers on a sandwich.',
    ],
  }, {
    title: ['杯子里的烟花', 'Fireworks in a Glass'],
    invite: ['要把杯子里的小烟花画大一点吗？', 'Shall we paint those tiny bubbles up close?'],
    scene: [
      '草地上的红白格野餐布旁，左边的白兔和右边戴淡紫蝴蝶结的粉色小花凑近了听。兔爪和绿叶托着两杯柠檬气泡水轻轻碰杯，每杯都有一片柠檬，细小气泡在阳光里一颗颗亮起来。',
      'Beside a red and white gingham blanket on the grass, a white bunny on the left and a pink flower wearing a lilac bow on the right lean in to listen. A paw and a leaf clink two glasses of sparkling lemonade, each with a lemon slice. Tiny bubbles catch the sun one by one.',
    ],
  }],
}

export function petArtInvite(page: Drawing, en: boolean): string {
  return art[page.kind][page.variant].invite[en ? 1 : 0]
}

export function petArtTitle(page: Drawing, en: boolean): string {
  return art[page.kind][page.variant].title[en ? 1 : 0]
}

export function petArtBrief(page: Drawing, en: boolean): string {
  const { choice, reply } = letters[page.kind].answers[page.variant]
  const { scene } = art[page.kind][page.variant]
  if (en) return [
    'Write one ready-to-use English text-to-image prompt. Return a single plain paragraph without a title, explanation or Markdown. Do not call tools, change the canvas or generate images.',
    'Keep the subject, count, colors and key gesture of this little drawing. ' + scene[1],
    'Use this exchange as inspiration for the mood only. The user chose “' + choice[1] + '” and the companion replied “' + reply[1] + '”',
    'Stage one immersive fairy-tale illustration with soft watercolor washes, colored pencil textures and warm, expressive details. Describe a clear focal point, light and depth. Fill the scene to every edge, with no words, watermark, frame, scrapbook, interface or stamps.',
  ].join(' ')
  return [
    '只写一段可直接用于文生图的中文提示词，纯文本，无标题、解释或 Markdown。不要调用工具、操作画布或生成图片。',
    '保留小画的主体、数量、配色和关键动作。' + scene[0],
    '用户选择了「' + choice[0] + '」，小伙伴回答「' + reply[0] + '」。这段对话只用来启发画面情绪。',
    '用柔和水彩铺色和彩铅笔触，把这个瞬间展开成一幅温暖的童话绘本插画。写清视觉焦点、光线和前后景层次。让人置身画中，景物延伸至画面边缘，画面无文字、水印、边框、画册、界面或印章。',
  ].join('')
}
