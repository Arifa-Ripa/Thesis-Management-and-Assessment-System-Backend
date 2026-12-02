const express = require("express");
const router = express.Router();

const {
    getExaminerAssignmentGroups,
    saveExaminerAssignmentDraft,
    finalizeExaminerAssignments,
} = require("../../controllers/directorControllers/examinerAssignmentController");

const {
    authenticateToken,
    requireDirector,
} = require("../../middleware/authMiddleware");

// All routes below require:
// 1. A valid login token.
// 2. A current director account.
router.use(authenticateToken, requireDirector);

// Load groups and active teachers.
router.get("/", getExaminerAssignmentGroups);

// Save one group's draft.
router.put("/:groupId/draft", saveExaminerAssignmentDraft);

// Finalize all groups.
router.post("/finalize", finalizeExaminerAssignments);

module.exports = router;