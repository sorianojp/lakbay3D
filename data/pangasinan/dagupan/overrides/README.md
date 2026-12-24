# Dagupan overrides

`roads.json` corrects OpenStreetMap data with measured values. Keys are OSM way IDs:

```json
{
  "96383800": { "width": 14.2, "lanes": 4, "source": "surveyed" }
}
```

Allowed fields: `width` (carriageway, meters), `lanes`, `name`, `bridgeName`, `passesOver` (true or false, bridges only) and `source`.
`source` is required and must be `surveyed` or `estimated`. Run `npm run city:bake` after editing.
