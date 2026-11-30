import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { SidebarMenuButton } from '@/components/ui/sidebar';
import { ATTENTION_STATUS, useApp } from '../../state';

const KIND_LABEL = { 'needs-input': 'Needs input', error: 'Error', finished: 'Finished' } as const;

/** Sidebar bell: every glow event, newest first. Clicking a row focuses that agent and marks it read. */
export function NotificationBell() {
  const { bell, actions } = useApp();
  const unread = bell.filter((b) => !b.read).length;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <SidebarMenuButton tooltip="Notifications" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
          <Bell /> Notifications
          {unread > 0 && (
            <span className="ml-auto rounded-full bg-[var(--status-waiting)] px-1.5 text-[10px] leading-4 font-medium text-black tabular-nums">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </SidebarMenuButton>
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="w-96 p-0">
        <div className="flex items-center gap-1 border-b px-3 py-2">
          <span className="flex-1 text-sm font-medium">Notifications</span>
          <Button variant="ghost" size="sm" disabled={!unread} onClick={() => actions.markBellRead()}>Mark all read</Button>
          <Button variant="ghost" size="sm" disabled={!bell.length} onClick={actions.clearBell}>Clear</Button>
        </div>
        <ScrollArea className="max-h-96">
          {!bell.length && <p className="p-4 text-sm text-muted-foreground">Nothing yet. Agents that finish or need you show up here.</p>}
          <ul>
            {bell.map((b) => (
              <li key={b.id}>
                <button
                  onClick={() => {
                    actions.openAgent(b.agentId);
                    actions.markBellRead([b.id]);
                  }}
                  className="flex w-full items-start gap-2.5 px-3 py-2 text-left hover:bg-muted/60"
                >
                  <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: `var(--status-${ATTENTION_STATUS[b.kind]})` }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2 text-sm">
                      <span className={b.read ? 'text-muted-foreground' : 'font-medium'}>{b.agentName}</span>
                      <span className="sr-only">{KIND_LABEL[b.kind]}</span>
                      <time className="ml-auto shrink-0 text-xs text-muted-foreground" dateTime={new Date(b.ts).toISOString()}>
                        {new Date(b.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </time>
                    </span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">{b.text}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </ScrollArea>
      </PopoverContent>
    </Popover>
  );
}
