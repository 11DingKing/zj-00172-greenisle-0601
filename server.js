const express = require("express");
const cors = require("cors");
const path = require("path");
const app = express();

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.use("/api/areas", require("./routes/areas"));
app.use("/api/tasks", require("./routes/tasks"));
app.use("/api/maintenance", require("./routes/maintenance"));
app.use("/api/typhoon", require("./routes/typhoon"));
app.use("/api/stats", require("./routes/stats"));
app.use("/api/inventory", require("./routes/inventory"));
app.use("/api/pest", require("./routes/pest"));

app.get("/api", (req, res) => {
  res.json({
    name: "海岛植被恢复养护管理系统 API",
    version: "1.0.0",
    endpoints: {
      areas: "/api/areas",
      tasks: "/api/tasks",
      maintenance: "/api/maintenance",
      typhoon: "/api/typhoon",
      stats: "/api/stats/overview",
      inventory: "/api/inventory/stock",
      pest: "/api/pest/records",
    },
  });
});

const PORT = process.env.PORT || 3010;
app.listen(PORT, () => {
  console.log(`海岛植被恢复养护管理系统已启动: http://localhost:${PORT}`);
});
