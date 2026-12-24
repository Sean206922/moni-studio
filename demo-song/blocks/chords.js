note("<[d3,f3,a3,c4,e4] [bb2,d3,f3,a3,c4] [f3,a3,c4,e4,g4] [c3,e3,g3,b3,d4]>")
  .s("supersaw").attack(.03).release(.4)
  .lpf(sine.range(700, 2200).slow(4)).gain(.34).room(.5).roomsize(3)
