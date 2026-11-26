import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { ConfigError, IS_SERVERLESS } from '../db';

// Deployed builds must supply their own signing secret: a default baked into
// the source would let anyone who reads the repo forge a login. Local
// development gets a throwaway one so the app runs with zero setup.
const DEV_SECRET = 'local-development-only-secret';

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret) return secret;
  if (IS_SERVERLESS || process.env.NODE_ENV === 'production') {
    throw new ConfigError('JWT_SECRET is not set. Add it to your site settings, then redeploy.');
  }
  return DEV_SECRET;
}

export interface AuthRequest extends Request {
  userId?: string;
}

export function authenticate(req: AuthRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No token provided' });
    return;
  }

  const token = authHeader.slice(7);
  const secret = jwtSecret(); // outside the try: a missing secret is a config error, not a bad token
  try {
    const payload = jwt.verify(token, secret) as { userId: string };
    req.userId = payload.userId;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

// Attaches userId when a valid token is present, but never rejects the request.
// Used by public tag pages that show more to venue staff.
export function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const secret = jwtSecret();
    try {
      const payload = jwt.verify(authHeader.slice(7), secret) as { userId: string };
      req.userId = payload.userId;
    } catch {
      // Expired or bad token: treat as anonymous
    }
  }
  next();
}

export function signToken(userId: string): string {
  return jwt.sign({ userId }, jwtSecret(), { expiresIn: '30d' });
}
