
const express = require("express");
const router = express.Router();

const proposalController = require("../../controllers/directorControllers/proposalController");

const {
    authenticateToken,
    requireChairmanPortal
} = require("../../middleware/authMiddleware");

// All proposal routes require authentication
// and Director or appointed faculty Chairman access.
router.use(authenticateToken, requireChairmanPortal);

// Get academic sessions
router.get(
    "/sessions",
    proposalController.getSessions
);

// Get active teachers
router.get(
    "/teachers",
    proposalController.getTeachers
);

// Get proposals
router.get(
    "/",
    proposalController.getProposals
);

// Save or edit an individual proposal decision
router.patch(
    "/:id",
    proposalController.updateProposal
);

module.exports = router;
