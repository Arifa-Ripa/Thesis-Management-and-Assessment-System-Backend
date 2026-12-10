const express = require("express");
const router = express.Router();

const proposalController = require("../../controllers/directorControllers/proposalController");

// Keep your existing authentication middleware.
const { authenticateToken, requireDirector } = require("../../middleware/authMiddleware");

// Get academic sessions
router.get(
    "/sessions",
    authenticateToken,
    requireDirector,
    proposalController.getSessions
);

// Get active teachers
router.get(
    "/teachers",
    authenticateToken,
    requireDirector,
    proposalController.getTeachers
);

// Get proposals
router.get(
    "/",
    authenticateToken,
    requireDirector,
    proposalController.getProposals
);

// Save or edit an individual proposal decision
router.patch(
    "/:id",
    authenticateToken,
    requireDirector,
    proposalController.updateProposal
);

module.exports = router;