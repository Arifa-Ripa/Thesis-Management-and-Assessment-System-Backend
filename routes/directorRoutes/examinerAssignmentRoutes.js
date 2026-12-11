
const express = require("express");
const router = express.Router();

const {
    getExaminerAssignmentGroups,
    saveExaminerAssignmentDraft,
} = require("../../controllers/directorControllers/examinerAssignmentController");

const {
    authenticateToken,
    requireDirector,
} = require("../../middleware/authMiddleware");

// ==========================================
// DIRECTOR ONLY ROUTES
// ==========================================

// Load examiner assignment data
router.get(
    "/",
    authenticateToken,
    requireDirector,
    getExaminerAssignmentGroups
);

// Save or update one group's examiner assignment
router.put(
    "/:groupId/draft",
    authenticateToken,
    requireDirector,
    saveExaminerAssignmentDraft
);

module.exports = router;
