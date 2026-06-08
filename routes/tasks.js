const express = require("express");
const db = require("../db/database");
const router = express.Router();
const StockService = require("../services/stockService");

router.get("/", (req, res) => {
  const { area_id } = req.query;
  let sql = `
    SELECT rt.*, a.name as area_name
    FROM restoration_tasks rt
    LEFT JOIN areas a ON rt.area_id = a.id
  `;
  const params = [];
  if (area_id) {
    sql += " WHERE rt.area_id = ?";
    params.push(area_id);
  }
  sql += " ORDER BY rt.id DESC";
  const tasks = db.prepare(sql).all(...params);

  for (const t of tasks) {
    t.stock_outs = db
      .prepare(
        `SELECT so.*, m.name as material_name, m.category as material_category, m.unit as material_unit
         FROM stock_out so LEFT JOIN materials m ON so.material_id = m.id
         WHERE so.task_id = ?`,
      )
      .all(t.id);
  }
  res.json(tasks);
});

router.get("/:id", (req, res) => {
  const task = db
    .prepare(
      `
    SELECT rt.*, a.name as area_name
    FROM restoration_tasks rt
    LEFT JOIN areas a ON rt.area_id = a.id
    WHERE rt.id = ?
  `,
    )
    .get(req.params.id);
  if (!task) return res.status(404).json({ error: "任务不存在" });
  task.stock_outs = db
    .prepare(
      `SELECT so.*, m.name as material_name, m.category as material_category, m.unit as material_unit
       FROM stock_out so LEFT JOIN materials m ON so.material_id = m.id
       WHERE so.task_id = ?`,
    )
    .all(task.id);
  res.json(task);
});

router.get("/:id/observations", (req, res) => {
  const task = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.id);
  if (!task) return res.status(404).json({ error: "任务不存在" });
  const observations = db
    .prepare(
      `
    SELECT * FROM survival_observations WHERE task_id = ? ORDER BY observation_date
  `,
    )
    .all(req.params.id);
  res.json(observations);
});

router.post("/", (req, res) => {
  const {
    area_id,
    tree_species,
    quantity,
    plant_date,
    maintenance_team,
    survival_threshold,
    parent_task_id,
    is_replant,
    material_id,
    stock_operator,
  } = req.body;
  if (
    !area_id ||
    !tree_species ||
    !quantity ||
    !plant_date ||
    !maintenance_team
  ) {
    return res.status(400).json({ error: "缺少必填字段" });
  }

  try {
    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `
        INSERT INTO restoration_tasks (area_id, tree_species, quantity, plant_date, maintenance_team, survival_threshold, parent_task_id, is_replant)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `,
        )
        .run(
          area_id,
          tree_species,
          quantity,
          plant_date,
          maintenance_team,
          survival_threshold || 85,
          parent_task_id || null,
          is_replant || 0,
        );
      const taskId = info.lastInsertRowid;

      let warnings = [];
      if (material_id) {
        const outType = is_replant ? "补植领用" : "任务领用";
        const warning = StockService.processStockOut({
          materialId: material_id,
          quantity,
          outType,
          taskId,
          areaId: area_id,
          outDate: plant_date,
          operator: stock_operator || maintenance_team,
          notes: `${outType}：${tree_species} ${quantity}株`,
        });
        if (warning) warnings.push(warning);
      }
      return { taskId, warnings };
    });

    const result = tx();
    const task = db
      .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
      .get(result.taskId);
    task.stock_warnings = result.warnings;
    res.status(201).json(task);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post("/:id/observations", (req, res) => {
  const task = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.id);
  if (!task) return res.status(404).json({ error: "任务不存在" });
  const { observation_date, survival_rate, notes } = req.body;
  if (
    !observation_date ||
    survival_rate === undefined ||
    survival_rate === null
  ) {
    return res.status(400).json({ error: "缺少必填字段" });
  }

  try {
    const result = db.transaction(() => {
      const insertInfo = db
        .prepare(
          `
        INSERT INTO survival_observations (task_id, observation_date, survival_rate, notes)
        VALUES (?, ?, ?, ?)
      `,
        )
        .run(req.params.id, observation_date, survival_rate, notes || "");

      const recentObs = db
        .prepare(
          `
        SELECT observation_date, survival_rate FROM survival_observations
        WHERE task_id = ? ORDER BY observation_date DESC
      `,
        )
        .all(req.params.id);

      let triggerReplant = false;
      if (recentObs.length >= 3) {
        const lastThree = recentObs.slice(0, 3);
        const allBelow = lastThree.every(
          (r) => r.survival_rate < task.survival_threshold,
        );

        if (allBelow) {
          const dates = lastThree.map(
            (r) => new Date(r.observation_date + "T00:00:00"),
          );
          const months = new Set();
          dates.forEach((d) => months.add(d.getFullYear() * 12 + d.getMonth()));
          triggerReplant = months.size >= 3;
        }
      }

      let replantInfo = null;
      if (triggerReplant) {
        const existingReplant = db
          .prepare(
            `
          SELECT * FROM restoration_tasks
          WHERE parent_task_id = ? AND is_replant = 1 AND status != '已完成'
        `,
          )
          .get(task.id);

        if (!existingReplant) {
          const targetAlive = Math.ceil(
            (task.quantity * task.survival_threshold) / 100,
          );
          const currentAlive = Math.ceil((task.quantity * survival_rate) / 100);
          const shortfall = targetAlive - currentAlive;
          const replantQty = Math.max(
            shortfall,
            Math.ceil(task.quantity * 0.1),
          );
          const today = new Date().toISOString().slice(0, 10);
          const info2 = db
            .prepare(
              `
            INSERT INTO restoration_tasks (area_id, tree_species, quantity, plant_date, maintenance_team, survival_threshold, parent_task_id, is_replant, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1, '进行中')
          `,
            )
            .run(
              task.area_id,
              task.tree_species,
              replantQty,
              today,
              task.maintenance_team,
              task.survival_threshold,
              task.id,
            );
          replantInfo = db
            .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
            .get(info2.lastInsertRowid);

          if (task.status !== "补植中") {
            db.prepare(
              "UPDATE restoration_tasks SET status = '补植中' WHERE id = ?",
            ).run(task.id);
          }
        }
      }

      const obs = db
        .prepare("SELECT * FROM survival_observations WHERE id = ?")
        .get(insertInfo.lastInsertRowid);

      return { obs, triggerReplant, replantInfo };
    })();

    const updatedTask = db
      .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
      .get(req.params.id);

    res.status(201).json({
      observation: result.obs,
      triggered_replant: result.triggerReplant,
      replant_task: result.replantInfo,
      parent_task_status: updatedTask.status,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id", (req, res) => {
  const { status } = req.body;
  const existing = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: "任务不存在" });
  db.prepare("UPDATE restoration_tasks SET status = ? WHERE id = ?").run(
    status || existing.status,
    req.params.id,
  );
  const task = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.id);
  res.json(task);
});

router.delete("/:id", (req, res) => {
  const existing = db
    .prepare("SELECT * FROM restoration_tasks WHERE id = ?")
    .get(req.params.id);
  if (!existing) return res.status(404).json({ error: "任务不存在" });

  const tx = db.transaction(() => {
    StockService.rollbackStockOutsByTaskId(req.params.id);
    db.prepare("DELETE FROM survival_observations WHERE task_id = ?").run(
      req.params.id,
    );
    db.prepare("DELETE FROM restoration_tasks WHERE id = ?").run(req.params.id);
  });
  tx();
  res.json({ message: "删除成功，关联出库已回滚" });
});

module.exports = router;
