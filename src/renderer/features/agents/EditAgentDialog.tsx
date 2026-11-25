import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Agent } from '../../model';
import { uiLog, useApp } from '../../state';
import { AgentFields } from './CreateAgentsDialog';

const fieldsOf = (a: Agent) => ({ name: a.name, role: a.role, instructions: a.instructions ?? '', model: a.model, tools: a.tools ?? [] });

/** Edit an agent made in Gargantua. Its own .claude/agents file is rewritten by main when it saves. */
export function EditAgentDialog({ agent, open, onClose }: { agent: Agent; open: boolean; onClose: () => void }) {
  const { providers, actions } = useApp();
  const models = providers.find((p) => p.id === agent.provider)?.models ?? ['default'];
  const [d, setD] = useState(() => fieldsOf(agent));
  useEffect(() => {
    if (open) setD(fieldsOf(agent));
  }, [open]);

  const save = () => {
    actions.editAgent(agent.id, { name: d.name.trim(), role: d.role.trim(), instructions: d.instructions.trim() || undefined, model: d.model, tools: d.tools.length ? d.tools : undefined });
    uiLog('info', 'edit agent', { agentId: agent.id, file: agent.managedFile ?? 'none' });
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Edit agent</DialogTitle>
          <DialogDescription>
            {agent.managedFile ? `Also updates .claude/agents/${agent.managedFile}.md.` : 'This agent has no agent file of its own; only Gargantua uses these settings.'} Changes apply the next time it starts.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="edit-name">Name</Label>
            <Input id="edit-name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
          </div>
          <AgentFields id="edit" more value={d} models={models} onChange={(p) => setD({ ...d, ...p })} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={!d.name.trim() || !d.role.trim()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
