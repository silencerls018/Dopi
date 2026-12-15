import type { PetText } from './petLetters'
import type { Drawing } from './petPost'
import type { PetPose } from './PetSprite'

// A follow-up belongs to a specific picture, not just its subject. A reply
// becomes a line she can remember and an action she can practise later.
type Pair<T> = readonly [T, T]
type Afterstory = {
  question: PetText
  choices: Pair<PetText>
  replies: Pair<PetText>
  poses: Pair<PetPose>
}

const stories: Record<Drawing['kind'], Pair<Afterstory>> = {
  garden: [{
    question: ['小花头上的星星一亮，飞来了一只小飞蛾。今晚谁值班？', 'A moth came to Flower’s star. Who’s on night duty?'],
    choices: [['小花举灯', 'Flower holds the light'], ['小飞蛾带路', 'The moth leads']],
    replies: [['小花站直啦，光能照到门口了。', 'Flower stands tall. The light reaches the gate.'], ['飞慢点，我腿没你翅膀长！', 'Slow down! My legs are shorter than your wings!']],
    poses: ['reach', 'flail'],
  }, {
    question: ['蝴蝶把小花的丝带当成同伴啦。它们想学个一样的动作。', 'A butterfly thinks Flower’s ribbon is a friend. Teach them a move?'],
    choices: [['一起点头', 'Nod together'], ['转个小圈', 'A little spin']],
    replies: [['风一吹，三颗脑袋一起点。', 'One breeze, three nodding heads.'], ['丝带转了两圈，我转晕啦。', 'Two ribbon twirls and I’m dizzy!']],
    poses: ['nuzzle', 'twirl'],
  }],
  bunny: [{
    question: ['兔导的第一场戏，演员只有我。先拍哪一幕？', 'I’m Bunny’s only actor. Which scene comes first?'],
    choices: [['假装很凶', 'Look fierce'], ['偷偷笑场', 'Try not to laugh']],
    replies: [['我已经很凶了！不许笑。', 'I am fierce! No laughing.'], ['导演的耳朵先笑弯了。', 'The director’s ears cracked up first.']],
    poses: ['pout', 'giggle'],
  }, {
    question: ['兔兔的纸飞机停在花丛里。下一封信要飞去哪儿？', 'Bunny’s paper plane landed in the flowers. Where should the next letter go?'],
    choices: [['寄给月亮', 'To the moon'], ['寄给明天的我', 'To tomorrow’s me']],
    replies: [['月亮签收啦。盖了个弯弯的章。', 'The moon signed with a crescent stamp.'], ['给明天的你留了一颗糖。', 'I saved tomorrow’s you a sweet.']],
    poses: ['stretch', 'gift'],
  }],
  sky: [{
    question: ['云鲸又打了个小喷嚏！这回把雨接在哪儿？', 'Cloud Whale sneezed! Where do we catch the rain?'],
    choices: [['小水壶里', 'In the watering can'], ['伸出手心', 'In our palms']],
    replies: [['这壶雨，留着浇花。', 'I saved this little shower for the flowers.'], ['接住了一滴，会挠痒痒！', 'I caught a drop. It tickles!']],
    poses: ['can', 'giggle'],
  }, {
    question: ['云兔兔藏起耳朵，我分不清哪只是它了。你来认？', 'Cloud Bunny hid its ears. How do we spot it?'],
    choices: [['会动的那朵', 'The one that moves'], ['最软的那朵', 'The softest one']],
    replies: [['嘘，我看见尾巴在动。', 'Shh! That tail just twitched.'], ['找到啦。软得我想打个盹。', 'Found it. Soft enough for a nap.']],
    poses: ['peek', 'yawn'],
  }],
  studio: [{
    question: ['上次画的小屋亮着灯。窗台上还空了一小块，放什么好？', 'Our little house has a sunny windowsill. What goes there?'],
    choices: [['摆张合照', 'Our photo'], ['放把小椅子', 'A little chair']],
    replies: [['合照里兔兔又闭眼啦。', 'Bunny blinked in our photo again.'], ['椅子给你，我坐窗台。', 'You get the chair. I’ll sit on the sill.']],
    poses: ['camera', 'wave'],
  }, {
    question: ['花藤在小窗上打了个结。想把它编成什么？', 'A vine curled up at the window. What shall we weave?'],
    choices: [['编个小花冠', 'A flower crown'], ['编个爱心', 'A heart']],
    replies: [['花冠戴好，开工！', 'Crown on. Let’s work!'], ['这个心有点歪，像我画的。', 'A lopsided heart. Looks like my work.']],
    poses: ['crown', 'heart'],
  }],
  dream: [{
    question: ['月亮秋千一直在晃。下一趟换谁坐？', 'Our moon swing is still moving. Who’s next?'],
    choices: [['你来，我推', 'You ride, I push'], ['一起挤一挤', 'We’ll squeeze in']],
    replies: [['再高一点！我快够到早晨了。', 'Higher! I can almost reach the morning.'], ['往里挪挪，还有兔兔的座位。', 'Scoot over. We need a seat for Bunny.']],
    poses: ['reach', 'hug'],
  }, {
    question: ['小船里还剩一颗捞来的星星。藏在哪里呢？', 'One star is left in our boat. Where do we hide it?'],
    choices: [['藏到枕头下', 'Under a pillow'], ['缝进衣兜', 'In a pocket']],
    replies: [['枕头底下亮亮的，做个好梦。', 'A little glow under the pillow. Sweet dreams.'], ['口袋漏光啦。嘘！', 'My pocket’s leaking light. Shh!']],
    poses: ['bunnyNap', 'tease'],
  }],
  berry: [{
    question: ['为了不再把蛋糕切歪，我带了尺子。你来检查？', 'I brought a ruler for the cake this time. Will you check?'],
    choices: [['这次很公平', 'Perfect halves'], ['你藏了一口', 'You hid a bite']],
    replies: [['两块一样大，草莓给你。', 'Even slices. You get the berry.'], ['那一口……是尺子吃的。', 'That bite… the ruler ate it.']],
    poses: ['berry', 'chew'],
  }, {
    question: ['杯子上画个记号吧，免得我又拿错吸管。你要哪一杯？', 'Let’s mark our cups so I stop mixing up the straws. Which is yours?'],
    choices: [['画星星的', 'The star'], ['画小花的', 'The flower']],
    replies: [['星星是你的。碰杯！', 'The star is yours. Cheers!'], ['小花那杯，我给你多放了草莓。', 'An extra berry for your flower cup.']],
    poses: ['cheer', 'berry'],
  }],
  lantern: [{
    question: ['上次那盏星星灯只能照到两双鞋。兔兔还在踮脚，怎么办呀？', 'Our star lantern only lights two pairs of shoes. Bunny’s on tiptoe. Any ideas?'],
    choices: [['把灯举高些', 'Lift it higher'], ['把兔兔抱起来', 'Pick Bunny up']],
    replies: [['举高一点，光圈就装得下我们啦。', 'Higher! Now we all fit in the light.'], ['我抱着兔兔，你牵着我。', 'I’ll hold Bunny. You hold my hand.']],
    poses: ['reach', 'hug'],
  }, {
    question: ['上回花灯把雏菊叫醒了。我想偷偷从它们身边走过去。', 'Last time our flower lantern woke the daisies. How do we sneak past?'],
    choices: [['给灯盖片叶子', 'Shade it with a leaf'], ['踮脚走，轻轻的', 'Tiptoe past']],
    replies: [['灯盖好啦。嘘，雏菊在睡觉。', 'Leaf in place. Shh, the daisies are asleep.'], ['我教会兔兔踮脚走啦。', 'I taught Bunny how to tiptoe.']],
    poses: ['nose', 'peek'],
  }],
  seaside: [{
    question: ['还记得贝壳里的副歌吗？我练了好久，给我打拍子吧。', 'Remember the shell’s chorus? I’ve practised. Count me in?'],
    choices: [['哗啦，哗啦', 'Swoosh, swoosh'], ['啪嗒，啪嗒', 'Pitter, patter']],
    replies: [['哗啦啦，唱到你最喜欢的那句了。', 'Swoosh! Here comes your favourite line.'], ['啪嗒啪嗒，小螃蟹也来伴舞了。', 'Pitter, patter! A little crab is dancing.']],
    poses: ['cheer', 'twirl'],
  }, {
    question: ['小鱼风筝的尾巴勾住了云。要往哪边拉？', 'Our fish kite caught a cloud. Which way do we pull?'],
    choices: [['往花圃这边', 'Towards the garden'], ['再放长一点线', 'Let the line out']],
    replies: [['鱼游回来，还带了一小片云。', 'The fish came home with a tiny cloud.'], ['线放长啦，风筝比我还会跑！', 'More line! That kite outruns me!']],
    poses: ['wave', 'flail'],
  }],
  picnic: [{
    question: ['兔兔又把三明治往自己这边挪了半厘米。我们怎么办？', 'Bunny nudged the sandwich closer again. What shall we do?'],
    choices: [['假装没看见', 'Pretend not to see'], ['再分它半块', 'Share another half']],
    replies: [['我闭着眼呢，什么也没看见。', 'Eyes closed. Didn’t see a thing.'], ['兔兔两只爪子都忙不过来啦。', 'Bunny has both paws full.']],
    poses: ['blink', 'giggle'],
  }, {
    question: ['上次杯子里的小烟花，我想再听一次。你来倒数？', 'Let’s hear those tiny fireworks in our glasses again. Count us in?'],
    choices: [['三、二、一！', 'Three, two, one!'], ['等兔兔一起', 'Wait for Bunny']],
    replies: [['三、二、一，噗！', 'Three, two, one… pop!'], ['兔兔的耳朵也跟着响了一下。', 'Even Bunny’s ears went pop!']],
    poses: ['cheer', 'hug'],
  }],
}

export function afterstory(page: Drawing) { return stories[page.kind][page.variant] }
