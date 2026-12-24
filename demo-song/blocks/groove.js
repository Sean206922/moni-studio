// 鼓和贝斯写在同一块：每次底鼓响，贝斯(orbit 2)就让一下
$: s("sbd ~ ~ ~ ~ ~ ~ sbd ~ ~ sbd ~ ~ ~ ~ ~")
  .gain(.75).duckorbit(2).duckattack(.16).duckdepth(.8)

$: s("~ white ~ white").decay(.13).sustain(0).hpf(1400).gain(.32).room(.15)

$: s("white*16").decay(.035).sustain(0).hpf(8000)
  .gain("[.05 .14 .08 .18]*4").swingBy(1/6, 8).pan(sine.range(.35, .65).slow(2))

$: note("<[d2 ~ ~ d2 ~ ~ c3 ~] [bb1 ~ ~ bb1 ~ d2 ~ ~] [f2 ~ ~ f2 ~ ~ e2 ~] [c2 ~ ~ c2 ~ g2 ~ e2]>")
  .s("sawtooth").lpf(520).lpq(4).decay(.3).sustain(.35).release(.06).gain(.5).orbit(2)
