const express = require("express");
const db = require("../db/database");
const router = express.Router();

router.get("/", (req, res) => {
  const { area_id, status } = req.query;
  let sql = `
    SELECT td.*, a.name as area_name, rt.tree_species as replant_species, rt.quantity as replant_quantity
    FROM typhoon_damages td
    LEFT JOIN areas a ON td.area_id = a.id
    LEFT JOIN restoration_tasks rt ON td.replant_task_id = rt.id
    WHERE 1=1
  `;
  const params = [];
  if (area_id) {
    sql += " AND td.area_id = ?";
    params.push(area_id);
  }
  if (status) {
    sql += " AND td.status = ?";
    params.push(status);
  }
  sql += " ORDER BY td.damage_date DESC, td.id DESC";
  const damages = db.prepare(sql).all(...params);
  res.json(damages);
});

router.get("/:id", (req, res) => {
  const damage = db
    .prepare(
      `
    SELECT td.*, a.name as area_name
    FROM typhoon_damages td
    LEFT JOIN areas a ON td.area_id = a.id
    WHERE td.id = ?
  `,
    )
    .get(req.params.id);
  if (!damage) return res.status(404).json({ error: "损毁记录不存在" });
  res.json(damage);
});

router.post("/", (req, res) => {
  const {
    area_id,
    typhoon_name,
    damage_type,
    quantity,
    damage_date,
    status,
    notes,
  } = req.body;
  if (!area_id || !typhoon_name || !damage_type || !quantity || !damage_date) {
    return res.status(400).json({ error: "缺少必填字段" });
  }
  const validTypes = ["倒伏", "枯死"];
  if (!validTypes.includes(damage_type)) {
    return res.status(400).json({ error: "损毁类型无效，应为：倒伏、枯死" });
  }
  try {
    const info = db
      .prepare(
        `
      INSERT INTO typhoon_damages (area_id, typhoon_name, damage_type, quantity, damage_date, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        area_id,
        typhoon_name,
        damage_type,
        quantity,
        damage_date,
        status || "待处理",
        notes || "",
      );
    const damage = db
      .prepare("SELECT * FROM typhoon_damages WHERE id = ?")
      .get(info.lastInsertRowid);
    res.status(201).json(damage);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", (req, res) => {
  const existing = db
    .prepare("SELECT * FROM typhoon_damages WHERE id = ?")
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: "损毁记录不存在" });
  const { typhoon_name, damage_type, quantity, damage_date, status, notes } =
    req.body;
  db.prepare(
    `
    UPDATE typhoon_damages SET
      typhoon_name = COALESCE(?, typhoon_name),
      damage_type = COALESCE(?, damage_type),
      quantity = COALESCE(?, quantity),
      damage_date = COALESCE(?, damage_date),
      status = COALESCE(?, status),
      notes = COALESCE(?, notes)
    WHERE id = ?
  `,
  ).run(
    typhoon_name || null,
    damage_type || null,
    quantity !== undefined ? quantity : null,
    damage_date || null,
    status || null,
    notes !== undefined ? notes : null,
    req.params.id,
  );
  const damage = db
    .prepare("SELECT * FROM typhoon_damages WHERE id = ?")
    .get(req.params.id);
  res.json(damage);
});

router.post("/:id/replant", (req, res) => {
  const damage = db
    .prepare("SELECT * FROM typhoon_damages WHERE id = ?")
    .get(req.params.id);
  if (!damage) return res.status(404).json({ error: "损毁记录不存在" });
  const { tree_species, plant_date, maintenance_team, survival_threshold } =
    req.body;
  if (!tree_species || !plant_date || !maintenance_team) {
    return res.status(400).json({ error: "缺少必填字段" });
  }
  const area = db
    .prepare("SELECT suitable_species FROM areas WHERE id = ?")
    .get(damage.area_id);
  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `
      INSERT INTO restoration_tasks (area_id, tree_species, quantity, plant_date, maintenance_team, survival_threshold, is_replant, status)
      VALUES (?, ?, ?, ?, ?, ?, 1, '进行中')
    `,
      )
      .run(
        damage.area_id,
        tree_species,
        damage.quantity,
        plant_date,
        maintenance_team,
        survival_threshold || 85,
      );
    db.prepare(
      "UPDATE typhoon_damages SET status = ?, replant_task_id = ? WHERE id = ?",
    ).run("已复栽", info.lastInsertRowid, damage.id);
    return info.lastInsertRowid;
  });
  const taskId = tx();
  const task = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(taskId);
  const updatedDamage = db
    .prepare("SELECT * FROM typhoon_damages WHERE id = ?")
    .get(damage.id);
  res.json({ damage: updatedDamage, replant_task: task });
});

router.delete("/:id", (req, res) => {
  const existing = db
    .prepare("SELECT * FROM typhoon_damages WHERE id = ?")
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: "损毁记录不存在" });
  db.prepare("DELETE FROM typhoon_damages WHERE id = ?").run(req.params.id);
  res.json({ message: "删除成功" });
});

module.exports = router;
