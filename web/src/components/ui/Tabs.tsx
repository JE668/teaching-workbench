'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

interface TabsContextValue {
  value: string;
  onValueChange: (value: string) => void;
}

const TabsContext = React.createContext<TabsContextValue | null>(null);

interface TabsProps {
  children: React.ReactNode;
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  className?: string;
}

const TabsRoot = React.forwardRef<HTMLDivElement, TabsProps>(
  ({ children, defaultValue, value, onValueChange, className, ...props }, ref) => {
    const [internalValue, setInternalValue] = React.useState(defaultValue || '');
    const controlled = value !== undefined;
    const currentValue = controlled ? value : internalValue;
    const handleValueChange = (nextValue: string) => {
      if (!controlled) setInternalValue(nextValue);
      onValueChange?.(nextValue);
    };

    const contextValue = React.useMemo(
      () => ({ value: currentValue, onValueChange: handleValueChange }),
      [currentValue]
    );

    return (
      <TabsContext.Provider value={contextValue}>
        <div ref={ref} className={cn('flex flex-col', className)} {...props}>
          {children}
        </div>
      </TabsContext.Provider>
    );
  }
);
TabsRoot.displayName = 'Tabs';

function useTabsContext() {
  const context = React.useContext(TabsContext);
  if (!context) {
    throw new Error('Tabs components must be used within Tabs');
  }
  return context;
}

interface TabsListProps extends React.HTMLAttributes<HTMLDivElement> {}

const TabsList = React.forwardRef<HTMLDivElement, TabsListProps>(
  ({ children, className, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn('inline-flex h-10 items-center justify-center rounded-xl bg-neutral-100 dark:bg-slate-800 p-1', className)}
        role="tablist"
        aria-orientation="horizontal"
        {...props}
      >
        {React.Children.map(children, (child) =>
          React.isValidElement(child)
            ? React.cloneElement(child as React.ReactElement<{ className?: string }>, {
                className: cn(
                  'relative flex h-8 w-max items-center justify-center rounded-lg px-4 text-sm font-medium transition-all duration-200',
                  'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white dark:hover:bg-slate-900',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500',
                  'data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-brand-600 dark:data-[state=active]:text-brand-300 data-[state=active]:shadow-sm',
                  (child.props as { className?: string } | undefined)?.className
                )
              })
            : child
        )}
      </div>
    );
  }
);
TabsList.displayName = 'TabsList';

interface TabsTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  value: string;
}

const TabsTrigger = React.forwardRef<HTMLButtonElement, TabsTriggerProps>(
  ({ value, className, children, ...props }, ref) => {
    const { value: contextValue, onValueChange } = useTabsContext();
    const isActive = value === contextValue;

    return (
      <button
        ref={ref}
        type="button"
        role="tab"
        aria-selected={isActive}
        value={value}
        data-state={isActive ? 'active' : 'inactive'}
        className={cn(
          'relative flex h-8 w-max items-center justify-center rounded-lg px-4 text-sm font-medium transition-all duration-200',
          'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white dark:hover:bg-slate-900',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500',
          'data-[state=active]:bg-white dark:data-[state=active]:bg-slate-900 data-[state=active]:text-brand-600 dark:data-[state=active]:text-brand-300 data-[state=active]:shadow-sm',
          className
        )}
        {...props}
        onClick={() => onValueChange(value)}
      >
        {children}
      </button>
    );
  }
);
TabsTrigger.displayName = 'TabsTrigger';

interface TabsContentProps extends React.HTMLAttributes<HTMLDivElement> {
  value: string;
}

const TabsContent = React.forwardRef<HTMLDivElement, TabsContentProps>(
  ({ value, children, className, ...props }, ref) => {
    const { value: contextValue } = useTabsContext();
    const isActive = value === contextValue;

    if (!isActive) return null;

    return (
      <div
        ref={ref}
        className={cn(
          'mt-4 ring-1 ring-neutral-200 dark:ring-slate-700 rounded-xl bg-white dark:bg-slate-900 p-4',
          'animate-fade-in',
          className
        )}
        role="tabpanel"
        tabIndex={0}
        {...props}
      >
        {children}
      </div>
    );
  }
);
TabsContent.displayName = 'TabsContent';

export const Tabs = Object.assign(TabsRoot, {
  List: TabsList,
  Trigger: TabsTrigger,
  Content: TabsContent,
});

export { TabsList, TabsTrigger, TabsContent };
