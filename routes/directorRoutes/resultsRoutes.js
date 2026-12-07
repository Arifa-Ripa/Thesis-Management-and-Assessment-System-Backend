
const express = require("express");
const router = express.Router();

const {
  authenticateToken,
  requireDirector,
} = require("../../middleware/authMiddleware");

const {
  getResultSessions,
  getDirectorResults,
} = require("../../controllers/directorControllers/resultsController");

router.use(authenticateToken, requireDirector);

router.get("/sessions", getResultSessions);

router.get("/:sessionId", getDirectorResults);

module.exports = router;
