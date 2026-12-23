import { Router } from 'express';
import { listDeadLetters, replayDeadLetter } from '../controllers/dlqController.js';

const router = Router();

router.get('/', listDeadLetters);
router.post('/:id/replay', replayDeadLetter);

export default router;
