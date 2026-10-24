
const express = require("express");
const router = express.Router();

const {
    authenticateToken,
    requireDirector
} = require("../../middleware/authMiddleware");

const {
    listAvailableSessions,
    getSubmissionPeriods,
    openSubmissionPeriod,
    closeSubmissionPeriod
} = require("../../controllers/directorControllers/submissionPeriodController");

// Load academic sessions from the database.
router.get(
    "/sessions",
    authenticateToken,
    listAvailableSessions
);

// Fetch submission periods.
router.get(
    "/",
    authenticateToken,
    getSubmissionPeriods
);

// Create, edit, or reopen a period.
router.post(
    "/",
    authenticateToken,
    requireDirector,
    openSubmissionPeriod
);

// Close a period.
router.patch(
    "/:id/close",
    authenticateToken,
    requireDirector,
    closeSubmissionPeriod
);

module.exports = router;
