# Height grid lined up with building outlines

- Suspected the satellite height grid was offset. Confirmed: 1.9 to 5.2 m north and -1.8 to 2.9 m east, by area, in all three outline sources.
- `pipeline/lib/buildings.mjs`: `findShift` and `sampleHeights` measure and correct it per 2 km block; `city:fetch` prints the range.
- Buildings with a satellite height used in the bake: 67,201 to 68,773 (2,755 gained a reading, 1,183 lost theirs; why each was lost was not checked).
- Average error against 43 buildings with mapped floors did not improve: 2.70 to 2.69 m. The offset was not why heights looked low.
