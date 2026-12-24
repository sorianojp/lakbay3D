# Dagupan overrides

`roads.json` corrects OpenStreetMap data with measured values. Keys are OSM way IDs:

```json
{
  "96383800": { "width": 14.2, "lanes": 4, "source": "surveyed" }
}
```

Allowed fields: `width` (carriageway, meters), `lanes`, `name`, `bridgeName`, `passesOver` (true or false, bridges only) and `source`.
`source` is required and must be `surveyed` or `estimated`. Run `npm run city:bake` after editing.

## Buildings

`buildings.json` holds confirmed facts about single buildings. These beat every estimate. Keys are the building's `id` in `raw/buildings.json`:

```json
{
  "5c34875c-e2fc-40ac-be7f-55d0dd4b4623": { "height": 18.5, "wallColor": "#e8dcc0", "source": "surveyed" }
}
```

Allowed fields: `height` (meters, to the top of the roof), `floors`, `wallColor`, `accentColor` (roof edge and awnings), `shutterColor`,
`facade` (upper floors: `windows`, `ribbon`, `balcony`, `glass` or `plain`), `ground` (`shutters`, the default, or `glass`), `sign` (name as read in the photo,
plain lettering only) with `signTextColor`, `signColor` (board; leave out for loose letters) and `signAt` (`roof`, or `band` for a board
across the whole wall) and `signFrom` (where the photo was taken, `[lng, lat]`, so the sign goes on that wall), `class` (such as `commercial`), `roof` (such as `flat`), `model` (a hand-made model from `src/regions/pangasinan/dagupan/`), `name`, `source` and `note`.
`source` is required and must be `surveyed` (measured on site) or `photo` (read from a photo).
