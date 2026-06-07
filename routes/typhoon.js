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
  const { tree_species, plant_date, maintenance_team, survival_threshold, material_id, stock_operator } =
    req.body;
  if (!tree_species || !plant_date || !maintenance_team) {
    return res.status(400).json({ error: "缺少必填字段" });
  }
  try {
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
      const taskId = info.lastInsertRowid;
      db.prepare(
        "UPDATE typhoon_damages SET status = ?, replant_task_id = ? WHERE id = ?",
      ).run("已复栽", taskId, damage.id);

      let warnings = [];
      if (material_id) {
        const mat = db.prepare("SELECT * FROM materials WHERE id = ?").get(material_id);
        if (!mat) throw new Error("指定的物料不存在");
        if (mat.current_stock < damage.quantity) {
          throw new Error(
            `【${mat.name}】库存不足：当前 ${mat.current_stock}${mat.unit}，需要 ${damage.quantity}${mat.unit}`,
          );
        }
        db.prepare(
          `INSERT INTO stock_out (material_id, quantity, out_type, task_id, area_id, out_date, operator, notes)
           VALUES (?, ?, '补植领用', ?, ?, ?, ?, ?)`,
        ).run(
          material_id,
          damage.quantity,
          taskId,
          damage.area_id,
          plant_date,
          stock_operator || maintenance_team,
          `台风复栽：${tree_species} ${damage.quantity}株`,
        );
        db.prepare("UPDATE materials SET current_stock = current_stock - ? WHERE id = ?").run(
          damage.quantity,
          material_id,
        );
        const after = db
          .prepare("SELECT current_stock, safety_stock, name, unit FROM materials WHERE id = ?")
          .get(material_id);
        if (after.current_stock <= after.safety_stock) {
          warnings.push({
            material_id,
            name: after.name,
            current_stock: after.current_stock,
            safety_stock: after.safety_stock,
            unit: after.unit,
          });
        }
      }
      return { taskId, warnings };
    });
    const result = tx();
    const task = db.prepare("SELECT * FROM restoration_tasks WHERE id = ?").get(result.taskId);
    task.stock_warnings = result.warnings;
    const updatedDamage = db.prepare("SELECT * FROM typhoon_damages WHERE id = ?").get(damage.id);
    res.json({ damage: updatedDamage, replant_task: task });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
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
