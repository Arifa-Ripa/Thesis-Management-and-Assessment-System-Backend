const express = require("express");
const router = express.Router();

const {
    getArchivedSessions,
    getSessionResults,
} = require("../../controllers/directorControllers/resultArchiveController");

router.get("/sessions", getArchivedSessions);

router.get("/sessions/:sessionId/results", getSessionResults);

module.exports = router;