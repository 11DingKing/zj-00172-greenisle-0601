const express = require("express");
const db = require("../db/database");
const router = express.Router();

router.get("/", (req, res) => {
  const areas = db.prepare("SELECT * FROM areas ORDER BY id").all();
  res.json(areas);
});

router.get("/:id", (req, res) => {
  const area = db
    .prepare("SELECT * FROM areas WHERE id = ?")
    .get(req.params.id);
  if (!area) return res.status(404).json({ error: "片区不存在" });
  res.json(area);
});

router.post("/", (req, res) => {
  const { name, slope_aspect, soil_condition, suitable_species } = req.body;
  if (!name || !slope_aspect || !soil_condition || !suitable_species) {
    return res.status(400).json({ error: "缺少必填字段" });
  }
  try {
    const info = db
      .prepare(
        `
      INSERT INTO areas (name, slope_aspect, soil_condition, suitable_species)
      VALUES (?, ?, ?, ?)
    `,
      )
      .run(name, slope_aspect, soil_condition, suitable_species);
    const area = db
      .prepare("SELECT * FROM areas WHERE id = ?")
      .get(info.lastInsertRowid);
    res.status(201).json(area);
  } catch (err) {
    if (err.message.includes("UNIQUE")) {
      return res.status(400).json({ error: "片区名称已存在" });
    }
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", (req, res) => {
  const { name, slope_aspect, soil_condition, suitable_species } = req.body;
  const existing = db
    .prepare("SELECT * FROM areas WHERE id = ?")
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: "片区不存在" });
  try {
    db.prepare(
      `
      UPDATE areas SET name = ?, slope_aspect = ?, soil_condition = ?, suitable_species = ?
      WHERE id = ?
    `,
    ).run(
      name || existing.name,
      slope_aspect || existing.slope_aspect,
      soil_condition || existing.soil_condition,
      suitable_species || existing.suitable_species,
      req.params.id,
    );
    const area = db
      .prepare("SELECT * FROM areas WHERE id = ?")
      .get(req.params.id);
    res.json(area);
  } catch (err) {
    if (err.message.includes("UNIQUE")) {
      return res.status(400).json({ error: "片区名称已存在" });
    }
    res.status(500).json({ error: err.message });
  }
});

router.delete("/:id", (req, res) => {
  const existing = db
    .prepare("SELECT * FROM areas WHERE id = ?")
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: "片区不存在" });
  db.prepare("DELETE FROM areas WHERE id = ?").run(req.params.id);
  res.json({ message: "删除成功" });
});

module.exports = router;
