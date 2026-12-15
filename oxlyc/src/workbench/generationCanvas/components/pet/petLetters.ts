import type { KeepsakeKind } from './PetKeepsakeArt'
import type { PetPose } from './PetSprite'

export type PetText = readonly [zh: string, en: string]
type Answer = {
  choice: PetText
  reply: PetText
  again: PetText
  recall: PetText
}
type Letter = {
  pose: PetPose
  question: PetText
  together: PetText
  thanks: PetText
  answers: readonly [Answer, Answer]
}

// Lines are authored in pairs. A souvenir is an illustration choice, never
// a saved message, thumbnail, project name or inference about the user.
export const letters: Record<KeepsakeKind, Letter> = {
  garden: {
    pose: 'bouquet',
    question: ['这朵小花明天要拍证件照。你说，给它戴点什么呀？', 'This flower needs a passport photo. What should it wear?'],
    together: ['我刚浇完水，小花说它想打扮一下。戴什么好呢？', 'After a drink, this little flower wants to dress up. What should it wear?'],
    thanks: ['哎呀，它一害羞，连叶子都要变粉了。', 'Look! Even its leaves are blushing.'],
    answers: [{
      choice: ['借它一颗星星', 'Lend it a star'],
      reply: ['拍好啦！它说晚上要站在路口，给你照亮回家的路。', 'All done! It wants to light your way home at night.'],
      again: ['还记得那颗星星吗？小花今天又要拍照啦，这回戴什么？', 'Remember the little star? It’s picture day again. What shall we try?'],
      recall: ['你借的星星，开花啦。', 'Your little star bloomed!'],
    }, {
      choice: ['系个和你一样的蝴蝶结', 'A bow just like yours'],
      reply: ['我分了半截丝带给它。风一吹，我们俩就一起点头。', 'I shared my ribbon. Now we nod together in the wind.'],
      again: ['上回系蝴蝶结的小花有妹妹啦。妹妹想戴什么呢？', 'Our flower with the bow has a little sister! What should she wear?'],
      recall: ['蝴蝶结姐妹，向你问好！', 'The bow sisters say hi!'],
    }],
  },
  bunny: {
    pose: 'hug',
    question: ['兔兔把简历递给我了。特长那栏写着「耳朵长」。让它干点什么呀？', 'Bunny applied for a job. Only skill on the list? Long ears. What can we offer?'],
    together: ['刚送你的兔兔说，它也想进剧组。小声问一下，缺什么人呀？', 'The bunny I gave you wants to join the crew. Who are we hiring?'],
    thanks: ['兔兔把这颗心写进简历啦。现在有两行了！', 'Bunny added your heart to its résumé. Two lines now!'],
    answers: [{
      choice: ['请兔导喊开拍', 'Let Bunny direct'],
      reply: ['左耳竖起来是开拍，两只都垂下来……是导演睡着啦。', 'Left ear up means action. Both down means the director fell asleep.'],
      again: ['兔导说想换份差事。也可能只是想换顶帽子。怎么安排？', 'Bunny wants a new job. Or maybe a new hat. What do you think?'],
      recall: ['兔导说，再摸一条！', 'Bunny calls for one more pat!'],
    }, {
      choice: ['坐纸飞机送信', 'Deliver mail by paper plane'],
      reply: ['第一封信飞到你手里了。里面只写了一个字，啾！', 'First delivery! The whole letter just says “Mwah!”'],
      again: ['小邮差今天把飞机停在我头上。要给它派什么活儿？', 'Our mail pilot landed on my head. What’s the next job?'],
      recall: ['兔兔来送你的摸摸啦。', 'A pat by bunny mail!'],
    }],
  },
  sky: {
    pose: 'reach',
    question: ['我在画布边上捡到一朵云。它好像在动，你看像什么？', 'I found a cloud on the edge of the canvas. What does it look like to you?'],
    together: ['刚才我踮脚往画布外面瞧，有朵云在跟着我。像什么呀？', 'A cloud followed me along the edge of the canvas. What could it be?'],
    thanks: ['它把心叼走了！等下雨，会掉好多小心心吗？', 'It took the heart! Do you think it’ll rain tiny hearts?'],
    answers: [{
      choice: ['一只来换气的小鲸鱼', 'A whale coming up for air'],
      reply: ['呼——它喷了一小片雨。刚好只够浇我们俩的花。', 'Whoosh! A tiny shower. Just enough for our flowers.'],
      again: ['上次那只云鲸游回来啦，还带了个朋友。你看像谁？', 'Our cloud whale brought a friend. Who do you see?'],
      recall: ['云鲸，等等我呀！', 'Wait for me, sky whale!'],
    }, {
      choice: ['兔兔的云朵分身', 'Bunny’s cloud twin'],
      reply: ['难怪怎么数都多一只。今晚数到它，我就睡觉。', 'So that’s the extra bunny! I’ll count up to this one at bedtime.'],
      again: ['云兔兔今天藏起了耳朵。你猜它在扮谁？', 'Our cloud bunny hid its ears. Who is it pretending to be?'],
      recall: ['云兔兔在上面偷看！', 'Cloud Bunny is peeking!'],
    }],
  },
  studio: {
    pose: 'camera',
    question: ['要是我能住进你画的世界，能给我留扇什么样的窗呀？', 'If I lived in a world you made, what kind of window could I have?'],
    together: ['刚才看画面的时候，我偷偷挑了个角落盖小屋。给我留扇什么窗？', 'While we were looking, I picked a corner for a tiny house. What window would you give me?'],
    thanks: ['这颗心我贴在门上啦。以后你来，不用敲门。', 'That heart goes on the door. You can come in without knocking.'],
    answers: [{
      choice: ['一扇亮着暖灯的窗', 'A window with a warm light'],
      reply: ['灯开好了。你画得再晚，抬头也能看见有人陪你。', 'Light’s on. Even if you draw late, look up and I’ll be there.'],
      again: ['亮灯的小屋要加盖一层了！楼上给你住，开扇什么窗？', 'Our little lit-up house is getting a floor just for you. Which window?'],
      recall: ['小屋亮灯啦，等你回家。', 'The light’s on for you.'],
    }, {
      choice: ['让花藤爬满窗台', 'Let flowers climb the sill'],
      reply: ['我特意留了一个小缝。你路过的时候，我就从这里喊你。', 'I left a little gap so I can call out when you go by.'],
      again: ['花藤都爬到屋顶啦。再给兔兔开扇什么窗？', 'Vines all the way to the roof! Which window should Bunny get?'],
      recall: ['花藤里探头的那个，是我！', 'That’s me in the vines!'],
    }],
  },
  dream: {
    pose: 'yawn',
    question: ['如果今晚我们能做同一个梦，你想在哪儿碰头？', 'If we can share a dream tonight, where should we meet?'],
    together: ['刚才梦到你啦。只差一点就追上了……下次约在哪儿？', 'I dreamed about you! I almost caught up. Where should we meet next time?'],
    thanks: ['这下有记号啦。做梦也不会走散了。', 'A landmark! Now we’ll find each other, even in dreams.'],
    answers: [{
      choice: ['月亮底下荡秋千', 'On a swing under the moon'],
      reply: ['我把绳子放长了一点。荡到最高的时候，脚尖能碰到早晨。', 'I made the ropes longer. At the top, our toes can touch morning.'],
      again: ['上回秋千荡得好高！今天还去那儿，还是换个地方？', 'We swung so high last time! Same place tonight, or somewhere new?'],
      recall: ['秋千还在晃呢……', 'The swing is still swaying…'],
    }, {
      choice: ['坐小船去捞星星', 'Fish for stars in a boat'],
      reply: ['船票画了两张。兔兔嘛……塞进我口袋就行。', 'Two tickets. Bunny can ride in my pocket.'],
      again: ['船上的星星还没数完呢。今晚去哪儿玩？', 'There are still stars to count on our boat. Where to tonight?'],
      recall: ['唔，船票还在口袋里。', 'Still got our boat tickets.'],
    }],
  },
  berry: {
    pose: 'berry',
    question: ['只剩最后一颗草莓了。要怎么变成两人份呀？', 'One strawberry left. How do we make it a treat for two?'],
    together: ['嘴角那点红色是……咳。最后一颗没吃，怎么分呀？', 'That red spot on my cheek is… ahem. How do we share the last berry?'],
    thanks: ['这颗心比草莓还甜。这个我舍不得吃。', 'Sweeter than a berry. I’m keeping this one.'],
    answers: [{
      choice: ['放在蛋糕中间，一人一半', 'Split a strawberry cake'],
      reply: ['切歪了一点点。大的那块归你，奶油胡子归我。', 'Oops, uneven slices. You get the big one. I get a cream moustache.'],
      again: ['还记得切歪的蛋糕吗？我学会用尺子啦。今天做什么？', 'Remember that lopsided cake? I’ve got a ruler now. What shall we make?'],
      recall: ['这次切蛋糕，我带了尺！', 'I brought a cake ruler!'],
    }, {
      choice: ['做两杯草莓牛奶', 'Make two strawberry milks'],
      reply: ['碰杯！等一下……我的吸管怎么伸到你那边去了。', 'Cheers! Hang on. How did my straw end up in your glass?'],
      again: ['我把两根吸管分开收好啦。这颗草莓怎么吃？', 'I’ve put our straws away separately. What about this berry?'],
      recall: ['碰杯！吸管没拿错吧？', 'Cheers! Right straw?'],
    }],
  },
  lantern: {
    pose: 'imagine',
    question: ['第一次一起出远门，兔兔天还没亮就系好了围巾。带哪盏灯呀？', 'Our first trip together! Bunny had a scarf on before dawn. Which lantern shall we take?'],
    together: ['嘘，花圃还在睡觉。兔兔要给咱们带路，提哪盏灯好呢？', 'Shh, the garden’s asleep. Which lantern should Bunny carry to light our way?'],
    thanks: ['咦，怎么又亮了一盏？哦，是你贴的心呀。', 'Wait, a second light? Oh, it’s your heart sticker!'],
    answers: [{
      choice: ['橘色的星星灯', 'The orange star'],
      reply: ['兔兔走两步就回头。它怕灯光太小，装不下咱们三个。', 'Bunny keeps looking back to check we all fit in that little pool of light.'],
      again: ['上回咱们挤在一颗小星星底下走。今晚点哪盏灯？', 'Last time we huddled under one little star. Which lantern tonight?'],
      recall: ['往我这边挤挤，照得到！', 'Scoot closer, there’s light!'],
    }, {
      choice: ['粉色的花朵灯', 'The pink flower'],
      reply: ['糟啦，雏菊以为天亮了。我唱了三遍摇篮曲，才哄睡两朵。', 'Oops, the daisies think it’s morning. Three lullabies and only two are asleep.'],
      again: ['还记得被花灯叫醒的雏菊吗？这回我带了眼罩。点哪盏？', 'Remember the daisies we woke up? I brought sleep masks. Which lantern shall we light?'],
      recall: ['嘘，雏菊刚睡着。', 'Shh, the daisies just dozed off.'],
    }],
  },
  seaside: {
    pose: 'camera',
    question: ['走出花圃，拐个弯……哇，是海！兔兔连水手领都换好啦。先玩什么？', 'Just past the garden… the sea! Bunny’s already in a sailor collar. What first?'],
    together: ['快看，沙滩上那串小脚印是兔兔的。它在等咱俩，先玩什么呀？', 'See those tiny tracks in the sand? Bunny’s waiting for us. What shall we do first?'],
    thanks: ['这颗心贴在画里，涨潮也冲不走啦。', 'That heart’s safe on the page. Even high tide can’t wash it away.'],
    answers: [{
      choice: ['听贝壳唱歌', 'Listen to a seashell'],
      reply: ['兔兔听了一半就递给你了。它说下一句是副歌，最好听。', 'Bunny passed you the shell halfway through. The chorus is next, and that’s the best bit.'],
      again: ['上次那段副歌，我只会唱「哗啦啦」。今天去海边玩什么？', 'All I remember of that chorus is “swoosh, swoosh”. What shall we do at the beach today?'],
      recall: ['哗啦啦……该你唱啦！', 'Swoosh, swoosh… your turn!'],
    }, {
      choice: ['放红色小鱼风筝', 'Fly a red fish kite'],
      reply: ['小鱼游到天上去啦！兔兔把线分给我一截，腾出一只爪爪牵你。', 'The fish is swimming in the sky! Bunny let me hold the string to free up a paw for you.'],
      again: ['上回小红鱼游过的那朵云还在呢。今天去海边玩什么？', 'There’s the cloud our little fish swam past! What shall we do at the beach today?'],
      recall: ['空着的爪爪，给你牵。', 'A spare paw for you to hold.'],
    }],
  },
  picnic: {
    pose: 'hug',
    question: ['咱们刚铺好野餐布，篮子里就冒出个蝴蝶结。小花也跟来啦！先拿什么出来？', 'A little bow popped out of our picnic basket. Flower came too! What shall we unpack first?'],
    together: ['兔兔和小花在草地上给咱俩留了位置。我来铺野餐布，你挑点好吃的？', 'Bunny and Flower saved us a spot on the grass. I’ll spread the blanket. Will you pick a treat?'],
    thanks: ['就拿这颗心做书签吧。等咱俩老了，还能翻回这片草地。', 'Let’s use your heart as a bookmark. When we’re old and grey we can turn back to this meadow.'],
    answers: [{
      choice: ['分胡萝卜三明治', 'Share carrot sandwiches'],
      reply: ['兔兔把胡萝卜最多的那份推给了小花。又悄悄往回挪了半厘米。', 'Bunny gave Flower the sandwich with the most carrot. Then nudged it back just a whisker.'],
      again: ['这回两份胡萝卜我都称过啦，一样多。野餐先拿什么出来？', 'I weighed the carrots this time. Both portions match! What shall we unpack first?'],
      recall: ['就挪了半厘米，真的！', 'Just a whisker, promise!'],
    }, {
      choice: ['倒两杯柠檬气泡水', 'Pour two lemon sodas'],
      reply: ['你听，噗、噗、噗。小花说，这是它听过最小声的烟花。', 'Listen. Pop, pop, pop. Flower says those are the quietest fireworks ever.'],
      again: ['小花还惦记着上回杯子里的烟花呢。今天先拿什么出来？', 'Flower still talks about the fireworks in a glass. What shall we unpack first today?'],
      recall: ['噗！杯子里又放烟花啦。', 'Pop! More tiny fireworks.'],
    }],
  },
}
