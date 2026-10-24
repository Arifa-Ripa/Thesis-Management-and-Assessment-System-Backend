
const express = require("express");
const router = express.Router();

const dashboardController = require("../../controllers/adminControllers/dashboardController");
const {
  authenticateToken,
  requireAdmin,
} = require("../../middleware/authMiddleware");

router.get(
  "/stats",
  authenticateToken,
  requireAdmin,
  dashboardController.getDashboardStats
);

module.exports = router;
