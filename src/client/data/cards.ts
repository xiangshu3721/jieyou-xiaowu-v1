export interface HealingCard {
  id: string;
  title: string;
  keyword: string;
  imagery: string;
  message: string;
  openingQuestion: string;
  palette: [string, string];
  imageUrl?: string;
}

export const HEALING_CARDS: HealingCard[] = [
  {
    id: 'card-01',
    title: '留白之窗',
    keyword: '允许停顿',
    imagery: '午后微风吹动半开的纱帘，阳光斜落在空茶杯旁。',
    message: '你不必在筋疲力尽的时候，把人生所有的答案都想明白。先允许自己停半拍。',
    openingQuestion: '如果今天可以暂时放下一件最让你绷紧的事，你最想先放下哪一件？',
    palette: ['#f3ece1', '#dfcfb8'],
  },
  {
    id: 'card-02',
    title: '微光石阶',
    keyword: '只看一步',
    imagery: '薄雾里的石阶只照亮了脚下这一级，远处的路不必现在看清。',
    message: '路远的时候，把目光收回脚下这一步，就已经足够勇敢。',
    openingQuestion: '眼下压着你的这件事里，有没有哪一小部分是今天就能轻轻挪动一下的？',
    palette: ['#ece7dc', '#d5cab7'],
  },
  {
    id: 'card-03',
    title: '深水静流',
    keyword: '看见真实感受',
    imagery: '水面看似平静，底下却有缓慢而真实的水流在涌动。',
    message: '那些没说出口的委屈和累，并不是你脆弱，只是它们等了你很久。',
    openingQuestion: '在最近撑着往前的日子里，哪种情绪是你一直藏着、没太好意思说出来的？',
    palette: ['#e6ecea', '#c9d7d2'],
  },
  {
    id: 'card-04',
    title: '松手的风筝',
    keyword: '区分边界',
    imagery: '风筝线握得太紧会勒痛手心，放开一寸，风反而托住了它。',
    message: '有些重担原本就不全属于你，分清边界不是冷漠，而是保护心力。',
    openingQuestion: '最近让你很累的这件事里，哪一部分其实是你一直在替别人扛着？',
    palette: ['#efe8e2', '#dcc8bc'],
  },
  {
    id: 'card-05',
    title: '旧树新枝',
    keyword: '接纳变化',
    imagery: '老树干上生出嫩绿的新芽，过往的裂痕没有消失，却长出了新方向。',
    message: '感到卡住的时候，往往也是旧方式不再够用、新阶段正在敲门的时候。',
    openingQuestion: '在现在这个卡点里，你隐约觉得自己正在告别什么，又在期待什么？',
    palette: ['#e9eee4', '#cedbc4'],
  },
  {
    id: 'card-06',
    title: '暖灯归处',
    keyword: '不必独自硬扛',
    imagery: '天色暗下来时，巷口亮起一盏不刺眼的橘黄色小灯。',
    message: '习惯了一个人扛事的人，常常忘了“被好好听见”本身就是一种力量。',
    openingQuestion: '如果此刻有一个懂你、不评判你的人坐在对面，你最想先对他/她说哪一句？',
    palette: ['#f4e9dc', '#e5cca9'],
  },
  {
    id: 'card-07',
    title: '潮汐节律',
    keyword: '尊重起伏',
    imagery: '海浪退去时并非失去力量，只是在为下一次涌起蓄力。',
    message: '状态有高有低是人的自然节律，不必在低谷时责怪自己不够好。',
    openingQuestion: '最近让你自责或着急的，是事情本身，还是“我怎么还没调整好”这个念头？',
    palette: ['#e5ebf0', '#c7d5e2'],
  },
  {
    id: 'card-08',
    title: '林间小径',
    keyword: '忠于内心',
    imagery: '热闹的大路旁有一条铺满松针的小径，安静却通往想去的地方。',
    message: '别人的期待声音很大，但真正要过这一生的人，是你自己。',
    openingQuestion: '如果暂时不管别人怎么看，在这件事里，你心里最真实的愿望是什么？',
    palette: ['#e7ece5', '#cbd8c8'],
  },
  {
    id: 'card-09',
    title: '雨后屋檐',
    keyword: '情绪会流动',
    imagery: '急雨过后，屋檐滴落最后几颗水珠，空气里透出泥土的清气。',
    message: '再沉重的情绪也不会永远停在原地，只要被看见，它就开始松动。',
    openingQuestion: '最近这阵子，哪个瞬间让你觉得心里最堵，又是哪个瞬间稍微松过一口气？',
    palette: ['#eaeef2', '#cfd8e0'],
  },
  {
    id: 'card-10',
    title: '陶土与火',
    keyword: '温柔对待自己',
    imagery: '掌心温热地抚平陶胚的边缘，不急着定型，先感受它的质地。',
    message: '你已经很努力在撑住生活了，今天可以对自己说一句“辛苦了”。',
    openingQuestion: '回看最近这段时间，你有没有哪一次其实已经很不容易，却从来没肯定过自己？',
    palette: ['#f2e8e3', '#dfc9bd'],
  },
  {
    id: 'card-11',
    title: '远山轮廓',
    keyword: '拉远视角',
    imagery: '站在山坡上回头看，刚才困住脚步的沟坎，只是风景里的一小段。',
    message: '贴得太近时全是压力，退后半步，你才看得见自己手里的选择权。',
    openingQuestion: '如果把时间拉到一年后回头看今天，你觉得现在最值得你守住的是什么？',
    palette: ['#ebe8ef', '#d4cee0'],
  },
  {
    id: 'card-12',
    title: '微风风铃',
    keyword: '倾听直觉',
    imagery: '檐下风铃轻轻响了一声，提醒人从繁杂念头里回到当下。',
    message: '当你反复纠结拿不定主意时，身体和情绪的直觉往往已经悄悄给了提示。',
    openingQuestion: '说到眼下这个选择，一想到哪个方向让你心里更紧，哪个方向稍微轻一点？',
    palette: ['#f1ede4', '#ded5c2'],
  },
];

export function drawOneCard(excludeId?: string): HealingCard {
  const pool = excludeId ? HEALING_CARDS.filter((card) => card.id !== excludeId) : HEALING_CARDS;
  const index = Math.floor(Math.random() * pool.length);
  return pool[index] || HEALING_CARDS[0];
}
