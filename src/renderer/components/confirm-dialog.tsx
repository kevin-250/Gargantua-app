import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/** "Are you sure?" before a destructive action. */
export function ConfirmDialog({ open, title, description, action, onConfirm, onClose, children }: { open: boolean; title: string; description: string; action: string; onConfirm: () => void; onClose: () => void; children?: ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button variant="outline" autoFocus onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={() => (onClose(), onConfirm())}>{action}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
