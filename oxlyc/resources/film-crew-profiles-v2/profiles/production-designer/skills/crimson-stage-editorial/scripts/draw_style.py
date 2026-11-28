#!/usr/bin/env python3
"""Draw historically compatible ingredients without fixing canvas orientation."""

from __future__ import annotations

import argparse
import json
import random
import secrets


ERAS = {
    "han": {
        "label": "先秦—汉代灵感",
        "fine_silhouettes": ["交领绕襟长衣与长曳舞袖", "窄腰宽袖的层叠深衣", "素纱单衣灵感外层叠绢袍"],
        "fine_headpieces": ["玉笄与羽翎高髻", "鎏金铜簪组与简练高髻", "细铜铃发链与骨笄"],
        "fine_ornaments": ["组玉佩、环形玉饰与流苏耳坠", "细铜铃、玉坠与漆珠腰链", "鎏金护腕、玉佩与短穗香囊"],
        "textiles": ["汉代纱、罗、绮灵感织物与云气纹", "黑漆朱绘般的暗锦与素纱", "绢、苎麻与鸟兽抽象纹刺绣"],
    },
    "weijin": {
        "label": "魏晋—南北朝灵感",
        "fine_silhouettes": ["层叠交领宽袖长衫与曳地长裙", "轻纱披帛覆盖的修长衣裙", "衣带当风的宽袖束腰长袍"],
        "fine_headpieces": ["玉簪低髻与一束羽饰", "细链步摇与松散高髻", "月牙形佩饰与雕花木簪"],
        "fine_ornaments": ["温润玉坠、香囊与纤细耳珰", "细链步摇、臂钏与玉佩", "旧银护腕、羽扇坠与短穗腰饰"],
        "textiles": ["山水暗纹绢与轻纱", "流云纹暗锦、罗与披帛", "忍冬纹织物与克制金银线"],
    },
    "tang": {
        "label": "隋唐灵感",
        "fine_silhouettes": ["高腰长裙、短襦与宽幅披帛", "圆领舞袍叠束腰长裙", "束腰武舞服与多层旋摆"],
        "fine_headpieces": ["鎏金花冠、高髻与羽饰", "金步摇簪组与花钿灵感额饰", "宝石耳坠呼应的高髻发冠"],
        "fine_ornaments": ["金步摇、臂钏与玉珠腰坠", "流苏耳坠、珠链与鎏金护腕", "玉佩、细链腰饰与玛瑙短穗"],
        "textiles": ["宝相花织锦、绫罗与暗金线", "联珠纹绢罗与半透明披帛", "葡萄卷草暗纹、丝绸与轻纱"],
    },
    "song": {
        "label": "两宋灵感",
        "fine_silhouettes": ["对襟长褙子灵感外层与细褶长裙", "窄袖短衫叠层薄罗长裙", "修长垂坠衣裙与克制披帛"],
        "fine_headpieces": ["低髻细金簪与折枝花饰", "珍珠面饰灵感与玉簪", "纤细耳珰呼应的简洁高髻"],
        "fine_ornaments": ["珍珠耳饰、玉坠与香囊", "细金簪、玉佩与窄幅压襟", "乌金腰链、折枝花饰与旧银护腕"],
        "textiles": ["折枝花暗纹罗与细褶绢裙", "缠枝莲织纹、素绢与薄纱", "暗花罗、烟色绢与珍珠点光"],
    },
    "ming": {
        "label": "明代灵感",
        "fine_silhouettes": ["立领或交领袄裙灵感衣裙", "织金长袍叠宽袖披风", "马面裙灵感褶片与端庄长衫"],
        "fine_headpieces": ["金丝发冠与鎏金簪花", "珍珠围饰、玉簪与高髻", "细金冠与克制羽饰"],
        "fine_ornaments": ["玉佩、压襟与流苏耳坠", "珍珠围饰、鎏金护腕与香囊", "细链腰饰、玉坠与旧银耳珰"],
        "textiles": ["妆花灵感织锦、绸与罗纱", "缠枝花暗锦与金银线", "如意云纹绸缎与半透明纱"],
    },
}

SOCIAL_PACKAGES = {
    "royal": {
        "label": "皇室核心", "roles": ["公主", "后妃", "宗室贵女"], "use_finery": True,
        "luxury": "高华丽度；成组金玉珠饰与精细织绣，但只使用身份和场合允许的纹样",
        "settings": ["宫城内殿", "皇家园林", "册礼大殿", "宫廷宴乐台"],
        "props": ["宫灯、漆案与礼仪屏风", "香炉、帷幄与古铜灯", "仪仗陈设、鼓架与织物帷幕"],
        "background": ["女官、宫女与仪卫", "宫廷乐师与掌灯宫人", "侍女与礼仪执事"],
        "palettes": ["palace_crimson", "ivory_gauze", "indigo_night", "rich_brocade"],
        "actions": ["缓步穿过帷幕并从肩侧回望", "登上礼阶时回首，长袖与裙摆滞后", "持扇转腕后静止，目光骤然锁定镜头", "含泪抬眼，手指停在颊边"],
        "foregrounds": ["贴镜宽袖或披帛", "半透明纱幕", "垂落珠帘", "宫灯或礼仪扇边缘"],
    },
    "court": {
        "label": "宫廷职事", "roles": ["女官", "宫女", "宫廷乐伎", "宫廷舞者"], "use_finery": False,
        "silhouettes": ["规整交领上衣与素色长裙", "低装饰宽袖宫衣与轻便披帛", "便于职事或表演的束腰长衣"],
        "headpieces": ["单支玉簪与端正低髻", "细银簪、绢花与简洁高髻", "轻量步摇与低束发"],
        "ornaments": ["一对细耳珰与小型腰佩", "单枚玉坠、香囊与窄幅腰带", "少量银铜饰与轻质动态流苏"],
        "textiles": ["精细素绢、罗纱与低密度暗纹", "宫用细布、绢与克制织纹", "适合舞动的轻罗、绫与少量金银线"],
        "luxury": "低到中华丽度；整洁精良，舞者可有动态饰件，但不得达到后妃礼服规格",
        "settings": ["宫廷回廊", "偏殿职事空间", "宴乐舞台", "皇家园林值守处"],
        "props": ["素面宫灯、漆木案与帷帘", "鼓架、乐器与香炉", "卷帘、花台与灯架"],
        "background": ["同职宫人和掌灯者", "乐师与舞者", "女官、内侍与远处仪卫"],
        "palettes": ["palace_crimson", "ivory_gauze", "indigo_night", "celadon_mist"],
        "actions": ["提灯快步穿廊并警觉回望", "掀起帷幕后侧身穿过", "整理衣袖时突然抬眼", "在宴乐场边缘旋身收势"],
        "foregrounds": ["贴镜素色宫袖", "轻罗帷帘", "宫灯罩边缘", "表演用披帛或扇面"],
    },
    "noble": {
        "label": "贵族或官宦家庭", "roles": ["命妇", "官宦闺秀", "士族女子", "富户女子"], "use_finery": True,
        "luxury": "中华丽度；优质绢罗与适量金银玉饰，不冒用皇室专属纹章",
        "settings": ["官宦府邸正厅", "私家园林", "寺观回廊", "城市宅院书斋"],
        "props": ["琴案、香炉与书画屏风", "石灯、曲栏与卷帘", "茶器、乌木案与花窗"],
        "background": ["侍女与家仆", "琴师与访客", "亲眷与提灯侍从"],
        "palettes": ["ivory_gauze", "indigo_night", "celadon_mist", "palace_crimson"],
        "actions": ["穿过园林曲廊并回眸", "抬手拭去一滴眼泪", "持扇掀帘，身体形成克制扭转", "离开琴案时衣袖仍保持惯性"],
        "foregrounds": ["贴镜扇面", "半透明披帛", "花枝或竹帘", "琴案边缘或垂落衣袖"],
    },
    "urban": {
        "label": "城市平民", "roles": ["商户女儿", "织坊女工", "茶肆女子", "年轻歌者"], "use_finery": False,
        "silhouettes": ["整洁交领上衣、长裙与轻便外衫", "窄袖短衣叠素色长裙", "便于劳作的长衫与束腰裙"],
        "headpieces": ["单支银簪与低髻", "绢花、木簪与简洁发髻", "布巾与细铜发钗"],
        "ornaments": ["简单银耳饰与小香囊", "细铜佩件与单枚普通玉坠", "绢结、木珠和窄幅腰带"],
        "textiles": ["细布、素绢与克制小花纹", "普通罗纱、布与低密度织纹", "便于劳作的布料与少量绢边"],
        "luxury": "低到中华丽度；家境可体面但不使用皇室规格",
        "settings": ["临河店铺", "茶坊", "织坊或染坊", "桥市与城市街巷"],
        "props": ["布匹、竹篮与木案", "茶具、纸灯与木窗", "织机、线轴与染布架"],
        "background": ["商贩、顾客与脚夫", "工匠与邻里", "赶集者与民间乐人"],
        "palettes": ["ivory_gauze", "indigo_night", "celadon_mist", "earth_commoner"],
        "actions": ["抱着布匹穿过街巷并回头", "从织机前急促起身，衣袖和线穗滞后", "端起茶盘穿过人群，侧身避让后抬眼", "在店门前掀帘，风把裙摆推向镜头"],
        "foregrounds": ["贴镜布匹或染布", "竹篮边缘", "店帘或木窗框", "普通布袖或茶盘边缘"],
    },
    "rural": {
        "label": "乡野平民", "roles": ["农家女", "采茶女", "织女", "渔家女", "乡路旅人"], "use_finery": False,
        "silhouettes": ["交领布衣、实用窄袖与朴素长裙", "米白短衣叠褪色长裙", "便于行走劳作的层叠布衣"],
        "headpieces": ["木簪与布巾", "骨簪与低束发", "素色发带与简洁发髻"],
        "ornaments": ["小香囊与单件铜饰", "布结、木珠和简单银耳环", "无华丽首饰，仅一枚旧玉坠"],
        "textiles": ["本色麻、苎麻与粗细适中的普通布", "米白布、褪色靛布与无特权纹样", "耐用素布、低饱和植物染色与简单缝边"],
        "luxury": "朴素；本色织物与低密度配饰，不使用成组珠玉和重金冠",
        "settings": ["村巷土院", "茶山与田埂", "河埠渡口", "竹林古道", "乡集边缘"],
        "props": ["竹篮、陶罐与木门", "茶篓、石阶与草木", "船篷、渔网与旧木桩"],
        "background": ["村民与赶集者", "农人和远处儿童", "船夫与河岸行人"],
        "palettes": ["earth_commoner", "ivory_gauze", "celadon_mist"],
        "actions": ["提着竹篮沿田埂快步行走并回望", "从河埠登阶，湿润衣摆因动作向后滞留", "拨开竹枝穿过古道，布袖扫向镜头", "停下劳作后抬手拭泪，目光仍保持坚定"],
        "foregrounds": ["贴镜竹篮边缘", "茶叶、稻叶或竹枝", "船篷或渔网边缘", "朴素布袖或雨帘"],
    },
    "performer": {
        "label": "民间表演或祭礼人物", "roles": ["民间舞伎", "伶人", "鼓师", "祭礼领舞", "巡游乐伎"], "use_finery": False,
        "silhouettes": ["带长袖和披帛的民间表演服", "束腰舞衣与多层长裙", "便于旋转的长袍与轻量护腕"],
        "headpieces": ["羽饰发箍与铜铃", "绢花、木簪与细链步摇", "克制的鎏金发饰与高髻"],
        "ornaments": ["铜铃、流苏耳饰和短穗腰带", "旧银护腕、绢花与珠链", "木珠、普通玉石与小型臂钏"],
        "textiles": ["民间染色绢布、罗纱与醒目但非皇室纹样", "适合舞动的轻布、绫与少量金银线", "旧锦边、素绢和多层薄纱"],
        "luxury": "中等舞台华丽度；鲜明但不冒充皇室礼服",
        "settings": ["庙会戏台", "民间祭坛", "酒肆舞台", "城门节庆", "巡游队伍前方"],
        "props": ["鼓架、旗幡与灯笼", "香案、铜铃与帷幕", "乐器、木台与火盆"],
        "background": ["鼓手、乐师与观众", "祭礼执事与舞者", "商贩、香客与巡游者"],
        "palettes": ["palace_crimson", "rich_brocade", "ivory_gauze", "earth_commoner"],
        "actions": ["回眸甩袖，腰胯先转而肩颈后跟", "旋舞收势，一脚定轴而裙摆仍保持惯性", "击鼓前蓄力，鼓槌停在最高点", "穿过巡游旗幡，抬臂牵动长绸"],
        "foregrounds": ["贴镜长袖或披帛", "扇面或鼓槌", "旗幡与窄长绸带", "乐器或火盆边缘"],
    },
    "martial": {
        "label": "武职或旅途人物", "roles": ["女侠", "护卫", "边地旅人", "军中乐舞者"], "use_finery": False,
        "silhouettes": ["窄袖长袍、披风与轻量护腕", "便于骑行的层叠袍服与束腰裙", "实用短衣叠长摆和非机械轻甲"],
        "headpieces": ["高束发与木簪", "布巾、旧银发扣与低马尾", "简洁发冠与暗色披风帽"],
        "ornaments": ["腰牌、短穗与单枚玉佩", "护腕、小香囊与旧银耳饰", "低密度铜饰与实用腰带"],
        "textiles": ["耐磨布、皮革、绢边与低密度暗纹", "褪靛织物、烟褐布与旧银扣件", "层叠素布、轻量皮革与少量丝绸内层"],
        "luxury": "低到中华丽度；强调行动功能，不使用宫廷重冠",
        "settings": ["城门阴影", "驿道与古桥", "烽台内院", "山道客栈", "护送队伍旁"],
        "props": ["马具、旧木箱与灯笼", "兵器架、旗幡与石阶", "行囊、竹筒与系绳"],
        "background": ["护卫与行旅", "驿卒和马夫", "远处守军与商队"],
        "palettes": ["indigo_night", "earth_commoner", "palace_crimson"],
        "actions": ["快步穿过城门并从肩侧回望", "沿石阶奔行，披风和发尾向后滞飞", "握住剑柄侧身警戒但不拔出夸张特效", "俯身穿过风沙，抬臂护住面部后看向镜头"],
        "foregrounds": ["贴镜披风边缘", "旗幡或门框", "马具、行囊或系绳", "被风卷起的布袖与沙尘"],
    },
}

# Scene bundles keep occupation, place, props, action, foreground and atmosphere causal.
SCENE_BUNDLES = {
    "royal": [
        {"roles": ["公主", "后妃"], "setting": "宫城内殿", "props": "宫灯、漆案与礼仪屏风", "background": "女官、宫女与仪卫", "actions": ["缓步穿过帷幕并从肩侧回望", "含泪抬眼，手指停在颊边"], "foregrounds": ["半透明宫纱", "垂落珠帘"], "atmospheres": ["香炉薄烟与后方暖光烟柱", "帷幕后被烛光照亮的轻雾"]},
        {"roles": ["公主", "宗室贵女"], "setting": "皇家园林与曲廊", "props": "石灯、曲栏与宫扇", "background": "侍女与远处仪卫", "actions": ["穿过曲廊时回首，长袖和裙摆滞后", "持扇转腕后静止，目光锁定镜头"], "foregrounds": ["贴镜宫扇边缘", "花枝与轻纱披帛"], "atmospheres": ["园林水汽被暖灯切开", "门外细雨与檐下薄雾"]},
        {"roles": ["后妃", "宗室贵女"], "setting": "册礼大殿或宫廷宴乐台", "props": "仪仗陈设、鼓架与织物帷幕", "background": "礼仪执事、宫廷乐师与掌灯宫人", "actions": ["登上礼阶时回首，衣摆向后滞留", "在宴乐结束后旋身收势"], "foregrounds": ["贴镜宽袖或披帛", "礼仪扇与帷幕边缘"], "atmospheres": ["低位灯火烟与梁间薄雾", "头肩后被琥珀光照亮的烟层"]},
    ],
    "court": [
        {"roles": ["宫女", "女官"], "setting": "宫廷回廊与偏殿职事空间", "props": "素面宫灯、漆木案与卷帘", "background": "同职宫人与掌灯者", "actions": ["提灯快步穿廊并警觉回望", "整理衣袖时突然抬眼", "掀起卷帘后侧身穿过"], "foregrounds": ["贴镜素色宫袖", "宫灯罩或卷帘边缘"], "atmospheres": ["宫灯暖光穿过檐下水汽", "室内香烟与回廊薄雾"]},
        {"roles": ["宫廷乐伎", "宫廷舞者"], "setting": "宫廷宴乐舞台", "props": "鼓架、乐器、帷帘与香炉", "background": "乐师、舞者与远处仪卫", "actions": ["在宴乐场边缘旋身收势", "击鼓前蓄力，鼓槌停在最高点", "抱着乐器转身回望"], "foregrounds": ["表演用披帛或扇面", "鼓槌、琴弦或舞袖"], "atmospheres": ["低位火盆烟绕过衣摆", "舞袖卷起细尘与后方逆光烟柱"]},
    ],
    "noble": [
        {"roles": ["命妇", "官宦闺秀", "士族女子"], "setting": "官宦府邸与私家园林", "props": "琴案、香炉、花窗与书画屏风", "background": "侍女、家仆与访客", "actions": ["穿过园林曲廊并回眸", "离开琴案时衣袖仍保持惯性", "抬手拭去一滴眼泪"], "foregrounds": ["贴镜扇面", "花枝、竹帘或垂落衣袖"], "atmospheres": ["香炉烟线与窗外暖光", "园林水汽和被夕光照亮的薄雾"]},
        {"roles": ["富户女子", "官宦闺秀"], "setting": "城市宅院书斋或寺观回廊", "props": "茶器、乌木案、卷帘与石灯", "background": "侍女、香客与提灯侍从", "actions": ["持扇掀帘，身体形成克制扭转", "走下石阶时忽然回头"], "foregrounds": ["半透明披帛", "卷帘或石灯边缘"], "atmospheres": ["焚香薄烟被暖光切开", "门外细雨与檐下水汽"]},
    ],
    "urban": [
        {"roles": ["商户女儿"], "setting": "临河店铺与桥市", "props": "账册、布匹、竹篮与木案", "background": "商贩、顾客与脚夫", "actions": ["抱着布匹穿过店门并回头", "沿桥阶快步下行，衣摆向后滞留"], "foregrounds": ["贴镜布匹或店帘", "竹篮与木窗框"], "atmospheres": ["河面水汽与店内暖灯", "街巷薄尘被夕光照亮"]},
        {"roles": ["织坊女工"], "setting": "织坊或染坊", "props": "织机、线轴、染布架与木桶", "background": "工匠、女工与送货脚夫", "actions": ["从织机前急促起身，衣袖和线穗滞后", "拨开垂挂染布后抬眼"], "foregrounds": ["贴镜染布或线穗", "织机木框边缘"], "atmospheres": ["染坊水汽与窗外暖光", "纤维微尘在斜光中漂浮"]},
        {"roles": ["茶肆女子", "年轻歌者"], "setting": "城市茶坊或民间小舞台", "props": "茶具、纸灯、曲栏与乐器", "background": "顾客、跑堂与民间乐人", "actions": ["端起茶盘穿过人群，侧身避让后抬眼", "演唱结束后从帘边回眸"], "foregrounds": ["茶盘或店帘边缘", "贴镜普通布袖"], "atmospheres": ["茶汽与纸灯暖光", "舞台薄烟和人群后的光晕"]},
    ],
    "rural": [
        {"roles": ["农家女", "织女"], "setting": "村巷土院与家庭作坊", "props": "竹篮、陶罐、纺具与木门", "background": "家人、村民与远处儿童", "actions": ["提着竹篮穿过土院并回望", "停下纺织劳作后抬手拭泪"], "foregrounds": ["贴镜竹篮边缘", "木门框或朴素布袖"], "atmospheres": ["灶烟与门外暖光", "纺织微尘在斜光中漂浮"]},
        {"roles": ["采茶女", "农家女"], "setting": "茶山与田埂", "props": "茶篓、石阶、草木与竹棚", "background": "农人、采茶者与远处儿童", "actions": ["提着茶篓沿田埂快步行走并回望", "拨开茶枝后突然抬眼"], "foregrounds": ["贴镜茶叶或竹枝", "茶篓边缘与布袖"], "atmospheres": ["山间薄雾被朝阳切开", "泥土微尘与温暖侧逆光"]},
        {"roles": ["渔家女"], "setting": "河埠渡口", "props": "船篷、渔网、竹篓与旧木桩", "background": "船夫、河岸行人与远处渔舟", "actions": ["从河埠登阶，湿润衣摆向后滞留", "拨开船篷帘布后回望岸边"], "foregrounds": ["贴镜船篷或渔网边缘", "竹篓与水边芦叶"], "atmospheres": ["河面水汽与低位夕光", "细雨穿过船灯暖光"]},
        {"roles": ["乡路旅人"], "setting": "竹林古道或乡集边缘", "props": "行囊、竹杖、草棚与路边灯笼", "background": "赶集者、农人与远处行旅", "actions": ["拨开竹枝穿过古道，布袖扫向镜头", "从乡集人群中快步离开并回头"], "foregrounds": ["贴镜竹枝或草棚边缘", "行囊系带与朴素披巾"], "atmospheres": ["林间薄雾被暖光切开", "乡路尘埃和灯笼光晕"]},
    ],
    "performer": [
        {"roles": ["民间舞伎", "鼓师", "伶人"], "setting": "庙会或酒肆戏台", "props": "鼓架、乐器、旗幡与灯笼", "background": "鼓手、乐师、商贩与观众", "actions": ["回眸甩袖，腰胯先转而肩颈后跟", "旋舞收势，一脚定轴而裙摆仍有惯性", "击鼓前蓄力，鼓槌停在最高点"], "foregrounds": ["贴镜长袖、扇面或鼓槌", "旗幡与窄长绸带"], "atmospheres": ["火盆烟与戏台尘雾", "灯笼暖光穿过人群薄烟"]},
        {"roles": ["祭礼领舞", "巡游乐伎"], "setting": "民间祭坛或城门巡游", "props": "香案、铜铃、旗幡与木台", "background": "祭礼执事、舞者、香客与巡游者", "actions": ["穿过巡游旗幡，抬臂牵动长绸", "摇铃转身后突然静止并直视镜头"], "foregrounds": ["贴镜旗幡或铜铃", "长绸、羽饰与香烟"], "atmospheres": ["祭香烟柱被火光照亮", "巡游尘烟与灯火光晕"]},
    ],
    "martial": [
        {"roles": ["女侠", "护卫"], "setting": "城门阴影与驿道古桥", "props": "马具、旧木箱、旗幡与灯笼", "background": "护卫、行旅、驿卒与马夫", "actions": ["快步穿过城门并从肩侧回望", "沿石阶奔行，披风和发尾向后滞飞", "握住剑柄侧身警戒"], "foregrounds": ["贴镜披风或旗幡边缘", "马具、门框与系绳"], "atmospheres": ["道路尘烟被落日切开", "城门火光与潮湿雾气"]},
        {"roles": ["边地旅人", "军中乐舞者"], "setting": "烽台内院或山道客栈", "props": "兵器架、行囊、竹筒与石阶", "background": "守军、商队与客栈行旅", "actions": ["俯身穿过风沙，抬臂护住面部后看向镜头", "从烽台石阶转身下行，衣摆被风扬起"], "foregrounds": ["贴镜披巾与风沙", "石墙、门框或行囊系带"], "atmospheres": ["烽火烟与冷空气中的暖光", "山道尘雾被客栈灯火照亮"]},
    ],
}

PALETTES = {
    "palace_crimson": "宫廷绯焰：深黑、烟褐、朱红、酒红、暗金与琥珀",
    "ivory_gauze": "素纱照影：象牙白、米白、烟白、浅灰，配少量朱红或墨黑、古铜与琥珀；浅色衣料保留纹理",
    "indigo_night": "青黛夜行：青黛、石青、墨黑、烟灰、旧银，配少量暗红与琥珀",
    "celadon_mist": "青瓷烟雨：灰青、豆青、黛绿、米白、茶褐与少量朱砂",
    "earth_commoner": "乡野本色：未染麻色、米白、土褐、茶褐、褪靛、灰绿、暗赭与低饱和茜红",
    "rich_brocade": "绮色华彩：深绛、赭黄、暗绿、低饱和紫、石青与少量金色；按所选时代筛选，最多三个主色组",
}

SHOT_SETUPS = [
    {"scale": "贴脸近景", "camera": "略低于下颌的侧仰近摄，侧后方约25°，叠加6°荷兰角", "foreground": "前景只遮住画面边角，不能遮住眼睛"},
    {"scale": "胸像近景", "camera": "腰侧低机位上仰，侧后方约35°，叠加8°荷兰角", "foreground": "前景约占画面四分之一并形成柔滑散景"},
    {"scale": "半身动态景", "camera": "低于胸线的近距离斜仰，位于运动路线侧前方，叠加10°荷兰角", "foreground": "前景从侧下方斜切进入并明显失焦"},
    {"scale": "三分之二身", "camera": "贴地斜仰或舞台边缘侧仰，侧后方越肩回望，叠加12°荷兰角", "foreground": "前景沿人物动作的透视方向扫过镜头"},
    {"scale": "环境全身", "camera": "台阶上方约35°的俯冲斜拍，隔着环境物窥视，叠加7°荷兰角", "foreground": "前景形成强遮挡和纵深，但保留完整动作通道"},
]

EXPRESSIONS = ["冷静、自信、略带疏离", "克制的悲伤与警觉并存", "呼吸急促但目光坚定", "沉静克制，眼神直接", "泪光未落，脆弱中保持锋利"]
ATMOSPHERES = ["人物腰侧横向薄烟与后方逆光烟柱", "贴镜极薄烟纱与空间深处薄雾", "低位暖光源上升的少量烟气", "被动作卷起的细尘与远处香烟", "潮湿水汽与暖光晕", "门外细雨与檐下水汽被暖光切开"]


def choose(rng: random.Random, values: list):
    return rng.choice(values)


def draw_one(rng: random.Random, era_key: str) -> dict[str, object]:
    era = ERAS[era_key]
    social_key = choose(rng, list(SOCIAL_PACKAGES))
    social = SOCIAL_PACKAGES[social_key]
    palette_key = choose(rng, social["palettes"])
    shot = choose(rng, SHOT_SETUPS)
    scene = choose(rng, SCENE_BUNDLES[social_key])
    if social["use_finery"]:
        silhouette = choose(rng, era["fine_silhouettes"])
        headpiece = choose(rng, era["fine_headpieces"])
        ornaments = choose(rng, era["fine_ornaments"])
    else:
        silhouette = choose(rng, social["silhouettes"])
        headpiece = choose(rng, social["headpieces"])
        ornaments = choose(rng, social["ornaments"])
    return {
        "era_key": era_key,
        "era": era["label"],
        "social_key": social_key,
        "social_status": social["label"],
        "role": choose(rng, scene["roles"]),
        "costume_silhouette": silhouette,
        "headpiece": headpiece,
        "ornaments": ornaments,
        "luxury_and_permission": social["luxury"],
        "textile_and_pattern": choose(rng, era["textiles"] if social["use_finery"] else social["textiles"]),
        "palette_key": palette_key,
        "palette": PALETTES[palette_key],
        "setting": scene["setting"],
        "period_props": scene["props"],
        "background_people": scene["background"],
        "action": choose(rng, scene["actions"]),
        "expression": choose(rng, EXPRESSIONS),
        "shot_scale": shot["scale"],
        "camera": shot["camera"],
        "near_lens_foreground": choose(rng, scene["foregrounds"]) + "；" + shot["foreground"],
        "atmosphere": choose(rng, scene["atmospheres"]),
        "fixed_medium": "A photorealistic live-action editorial photograph of a real adult East Asian woman, captured through authentic optical photography with a real camera and lens; never CGI, a render, animation, a cartoon, or an illustration.",
        "fixed_face_realism": "Visible natural pores, fine facial vellus hair, slight uneven pigmentation, subtle under-eye texture, a few tiny believable blemishes, natural lip lines, slight facial asymmetry, realistic tear ducts, individual eyelashes, and flyaway hairs; restrained makeup, no beauty filter, no skin smoothing.",
        "fixed_depth": "24–35mm环境人像广角；f/1.4–f/2.0视觉等效；前虚—眼睛锐焦—后景虚化",
        "fixed_typography": "画面中段双行暖白署名：OXLYC；LIANG YUCHEN · AIGC VISUAL STUDIO",
        "branding_note": "The acronym AIGC is literal signature typography only and does not describe the visual medium.",
        "fixed_prompt_language": "The complete image-generation prompt body, including the negative prompt, must be English only.",
        "fixed_negative_embedding": "Append a complete Negative prompt: section to every individual prompt in the same copyable block; never provide only one shared negative list.",
        "canvas_rule": "正向提示词不写横竖、比例或像素；在生图工具中另行选择画幅",
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--era", choices=["random", *ERAS], default="random")
    parser.add_argument("--seed", type=int)
    parser.add_argument("--count", type=int, default=1, choices=range(1, 9))
    args = parser.parse_args()
    seed = args.seed if args.seed is not None else secrets.randbits(32)
    rng = random.Random(seed)
    draws = []
    for _ in range(args.count):
        era_key = args.era if args.era != "random" else choose(rng, list(ERAS))
        draws.append(draw_one(rng, era_key))
    print(json.dumps({"seed": seed, "draws": draws}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
