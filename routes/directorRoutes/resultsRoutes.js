
const express = require("express");
const router = express.Router();

const {
  authenticateToken,
  requireChairmanPortal,
} = require("../../middleware/authMiddleware");

const {
  getResultSessions,
  getDirectorResults,
} = require("../../controllers/directorControllers/resultsController");

// Director and appointed faculty Chairman can access results.
router.use(authenticateToken, requireChairmanPortal);

// Get available academic sessions
router.get("/sessions", getResultSessions);

// Get results for a selected academic session
router.get("/:sessionId", getDirectorResults);

module.exports = router;
