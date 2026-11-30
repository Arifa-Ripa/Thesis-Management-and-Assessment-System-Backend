const express = require('express');
const { authenticateToken } = require('../../middleware/authMiddleware');

const {
  getStudentSubmissions,
  saveStudentSubmission,
  getAvailableSupervisors,
} = require('../../controllers/studentControllers/studentSubmissionController');

const router = express.Router();

router.use(authenticateToken);

router.get('/', getStudentSubmissions);
router.get('/supervisors', getAvailableSupervisors);
router.post('/', saveStudentSubmission);

module.exports = router;