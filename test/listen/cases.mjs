/**
 * Requests to listen to, one or more for every way into the agent. `code` is a draft written by hand
 * for the case, so that the run needs no key. With --live, Claude answers instead.
 * `hear` is the part of the song to compare: first bar and number of bars.
 */
const GROOVE_TOP = `// 鼓和贝斯写在同一块：每次底鼓响，贝斯(orbit 2)就让一下
$: s("sbd ~ ~ ~ ~ ~ ~ sbd ~ ~ sbd ~ ~ ~ ~ ~")
  .gain(.75).duckorbit(2).duckattack(.16).duckdepth(.8)

$: s("~ white ~ white").decay(.13).sustain(0).hpf(1400).gain(.32).room(.15)
`
const BASS_NOTES = `$: note("<[d2 ~ ~ d2 ~ ~ c3 ~] [bb1 ~ ~ bb1 ~ d2 ~ ~] [f2 ~ ~ f2 ~ ~ e2 ~] [c2 ~ ~ c2 ~ g2 ~ e2]>")`
const DARK = `note("<[d3,f3,a3,c4] [bb2,d3,f3,a3] [f3,a3,c4,e4] [c3,e3,g3,b3]>")
  .s("supersaw").attack(.12).release(.7)
  .lpf(sine.range(380, 900).slow(8)).hpf(140).gain(.36).room(.8).roomsize(6)`

export const cases = [
  {
    id: 'groove',
    entry: '选中鼓的片段',
    open: { clip: 'groove' },
    request: '更有冲劲，但别变吵',
    hear: [9, 8],
    reply: '底鼓隔一小节换一种切分，军鼓前加了很轻的鬼音，反拍加了开镲，贝斯的起音更硬。',
    code: `// 鼓和贝斯写在同一块：每次底鼓响，贝斯(orbit 2)就让一下
$: s("<[sbd ~ ~ sbd ~ ~ ~ sbd ~ ~ sbd ~ ~ ~ ~ ~] [sbd ~ ~ ~ ~ ~ sbd ~ ~ ~ sbd ~ ~ sbd ~ ~]>")
  .gain(.72).duckorbit(2).duckattack(.13).duckdepth(.85)

$: s("~ white ~ white").decay(.11).sustain(0).hpf(1400).gain(.32).room(.12)
$: s("~ ~ ~ ~ ~ ~ ~ white ~ white ~ ~ ~ ~ ~ white").decay(.04).sustain(0).hpf(1800).gain(.09)

$: s("white*16").decay(.03).sustain(0).hpf(8000)
  .gain("[.04 .1 .07 .16]*4").swingBy(1/6, 8).pan(sine.range(.35, .65).slow(2))
$: s("[~ white]*4").decay(.1).sustain(0).hpf(6500).gain(.09)

${BASS_NOTES}
  .s("sawtooth").lpf(380).lpenv(2.2).lpdecay(.12).lpq(4).decay(.26).sustain(.3).release(.05).gain(.5).orbit(2)
`,
  },
  {
    id: 'hats',
    entry: '在编辑器里选中踩镲那两行',
    open: { clip: 'groove', lines: [7, 8] },
    request: '这几行松一点，像往后靠',
    hear: [9, 8],
    reply: '只动了踩镲：摇摆更大，整体往后拖了一点，音也少了三分之一左右。',
    code: `${GROOVE_TOP}
$: s("[white ~ white white]*2 [white ~ white ~]*2").decay("[.03 .03 .09 .03]*4").sustain(0).hpf(7500)
  .gain("[.12 .04 .16 .06]*4").swingBy(1/3, 8).late(.012).pan(sine.range(.35, .65).slow(2))

${BASS_NOTES}
  .s("sawtooth").lpf(520).lpq(4).decay(.3).sustain(.35).release(.06).gain(.5).orbit(2)
`,
  },
  {
    id: 'chords',
    entry: '选中和弦的片段',
    open: { clip: 'chords' },
    request: '更暗更远，给旋律留位置',
    hear: [9, 8],
    reply: '去掉了每个和弦最高的音，高频收到 900 Hz 以下，低频也让给贝斯，混响更大。',
    code: DARK,
  },
  {
    id: 'chords-again',
    entry: '不接受也不拒绝，在上一份草稿上接着说',
    open: { clip: 'chords' },
    first: { request: '更暗更远，给旋律留位置', code: DARK },
    request: '方向对。再留点空，改成切分的短和弦',
    hear: [9, 8],
    reply: '同样的和弦和音色，改成落在反拍的短音，尾巴交给混响。',
    code: `note("<[d3,f3,a3,c4] [bb2,d3,f3,a3] [f3,a3,c4,e4] [c3,e3,g3,b3]>")
  .struct("~ ~ x ~ ~ x ~ ~ ~ ~ x ~ ~ ~ ~ ~")
  .s("supersaw").attack(.01).decay(.22).sustain(.15).release(.18)
  .lpf(sine.range(600, 1300).slow(8)).hpf(140).gain(.5).room(.7).roomsize(5)`,
  },
  {
    id: 'pluck',
    entry: '选中旋律的片段',
    open: { clip: 'pluck' },
    request: '少一半音，留出呼吸',
    hear: [9, 8],
    reply: '16 个音留下 8 个：每句的开头、最高点和落点。其余没动。',
    code: `note("<[a4 ~ ~ ~ e5 ~ ~ c5] [~ ~ ~ f4 ~ ~ ~ ~] [a4 ~ ~ ~ g5 ~ ~ d5] [~ ~ ~ b4 ~ ~ ~ ~]>")
  .s("triangle").decay(.16).sustain(0).gain(1.3)
  .delay(.35).delaytime(60/132*.75).delayfeedback(.4).pan(.6)`,
  },
  {
    id: 'human',
    entry: '选中旋律的片段，要求很模糊',
    open: { clip: 'pluck' },
    request: '更像人弹的',
    hear: [9, 8],
    reply: '我理解成力度和时间不要那么齐：每个音轻重不同，稍微错开，重的音也更亮更长。',
    code: `note("<[a4 ~ c5 ~ e5 ~ d5 c5] [~ a4 ~ f4 ~ c5 ~ ~] [a4 ~ c5 ~ g5 ~ e5 d5] [~ d5 ~ b4 ~ g4 ~ ~]>")
  .s("triangle").decay(perlin.range(.12, .28)).sustain(0)
  .gain("<[1.25 1 .8 1 1.4 1 .75 .95] [1 .85 1 1.15 1 .7 1 1] [1.1 1 .9 1 1.45 1 1 .8] [1 1.2 1 .85 1 1 1 1]>")
  .late(perlin.range(0, .014)).lpf(perlin.range(1800, 5200))
  .delay(.35).delaytime(60/132*.75).delayfeedback(.4).pan(.6)`,
  },
  {
    id: 'only-first',
    entry: '两个片段共用代码，只改第一处',
    open: { clip: 'pluck', onlyThis: true },
    request: '第一次出现先藏起来，像从隔壁传来',
    hear: [1, 8],
    reply: '只改了第 3 小节这一处：高频收掉，混响变大，声音退到后面。第 9 小节的旋律没变。',
    code: `note("<[a4 ~ c5 ~ e5 ~ d5 c5] [~ a4 ~ f4 ~ c5 ~ ~] [a4 ~ c5 ~ g5 ~ e5 d5] [~ d5 ~ b4 ~ g4 ~ ~]>")
  .s("triangle").decay(.22).sustain(0).gain(.5).lpf(700).hpf(250)
  .delay(.45).delaytime(60/132*.75).delayfeedback(.5).room(.9).roomsize(5).pan(.6)`,
  },
  {
    id: 'percussion',
    entry: '新轨道，第 5 小节',
    open: { newTrackAt: 5 },
    request: '写一段能和 groove 咬住的切分打击乐',
    hear: [5, 4],
    reply: '写了两层很轻的敲击，落在底鼓的空隙里，第 4 小节末尾多几下，好接回开头。',
    name: 'perc',
    code: `// 高低两个木头一样的短音，躲开底鼓
$: note("<[~ ~ ~ a5 ~ ~ d5 ~ ~ ~ ~ a5 ~ d5 ~ ~]!3 [~ ~ ~ a5 ~ ~ d5 ~ ~ a5 ~ a5 d5 d5 a5 ~]>")
  .s("sine").penv(12).pdecay(.012).decay(.05).sustain(0).gain(1.3).pan("<.3 .7>*8").room(.12)
$: s("~ ~ white ~ ~ white ~ ~").decay(.06).sustain(0).bpf(3200).bpq(2).gain(.8).pan(.7)`,
  },
  {
    id: 'riser',
    entry: '新轨道，第 1 小节',
    open: { newTrackAt: 1 },
    request: '写 4 小节渐强的铺垫，把鼓引进来',
    hear: [1, 8],
    reply: '一层慢慢打开的噪声，加上越来越密的敲击，最后半拍收住，把第 5 小节的第一下让给底鼓。',
    name: 'riser',
    code: `// 噪声用 4 小节慢慢打开
$: s("white").slow(4).clip(.96).attack(6.4).release(.05).lpf(250).lpenv(5).lpattack(6.8).hpf(180).gain(.3).room(.3)

// 敲击越来越密，最后半拍留空
$: s("<~ [white*4] [white*8] [white*14 ~]>").decay(.05).sustain(0).hpf(1600)
  .gain(saw.range(.05, .42).slow(4)).room(.25)`,
  },
]
