
const express = require("express");
const router = express.Router();

const {
    authenticateToken,
    requireChairmanPortal
} = require("../../middleware/authMiddleware");

const {
    listAvailableSessions,
    getSubmissionPeriods,
    openSubmissionPeriod,
    closeSubmissionPeriod
} = require("../../controllers/directorControllers/submissionPeriodController");

// All Submission Control endpoints require Director or appointed Chairman access.
router.use(authenticateToken, requireChairmanPortal);

// Load academic sessions.
router.get("/sessions", listAvailableSessions);

// Fetch submission periods.
router.get("/", getSubmissionPeriods);

// Create, edit, or reopen a period.
router.post("/", openSubmissionPeriod);

// Close a period.
router.patch("/:id/close", closeSubmissionPeriod);

module.exports = router;
