'use client';

import * as React from 'react';
import { cn } from '../../lib/utils';

interface AvatarProps extends React.HTMLAttributes<HTMLDivElement> {
  src?: string;
  alt?: string;
  fallback?: React.ReactNode;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  shape?: 'circle' | 'square';
}

const sizeClasses = {
  xs: 'h-6 w-6 text-xs',
  sm: 'h-8 w-8 text-sm',
  md: 'h-10 w-10 text-base',
  lg: 'h-12 w-12 text-lg',
  xl: 'h-16 w-16 text-xl',
  '2xl': 'h-24 w-24 text-2xl',
};

const shapeClasses = {
  circle: 'rounded-full',
  square: 'rounded-xl',
};

// SVG for default avatar fallback
const DEFAULT_AVATAR_SVG = (
  <svg className="h-1/2 w-1/2" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M24 20.993V24H0v-2.996A14.977 14.977 0 0112.004 15c4.904 0 9.26 2.354 11.996 5.993V24h-2.996c-.423-1.134-1.146-2.167-2.177-3.028A15.045 15.045 0 0012.003 5c-4.904 0-9.26 2.354-11.996 5.993V5a15.031 15.031 0 0111.994-2.99V0h2.996v2.997A15.018 15.018 0 0124 15c0 4.655-2.47 8.676-6.115 10.993z" />
  </svg>
);

export function Avatar({
  className,
  src,
  alt,
  fallback,
  size = 'md',
  shape = 'circle',
  ...props
}: AvatarProps) {
  const [imageError, setImageError] = React.useState(false);

  return (
    <div
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden bg-neutral-100 dark:bg-slate-800',
        shapeClasses[shape],
        sizeClasses[size],
        className
      )}
      {...props}
    >
      {src && !imageError ? (
        <img
          src={src}
          alt={alt}
          className="h-full w-full object-cover"
          onError={() => setImageError(true)}
        />
      ) : (
        fallback || DEFAULT_AVATAR_SVG
      )}
    </div>
  );
}

export interface AvatarGroupProps extends React.HTMLAttributes<HTMLDivElement> {
  max?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
}

export function AvatarGroup({
  className,
  children,
  max = 5,
  size = 'md',
  ...props
}: AvatarGroupProps) {
  const childrenArray = React.Children.toArray(children);
  const visibleChildren = childrenArray.slice(0, max);
  const remainingCount = childrenArray.length - max;

  return (
    <div className={cn('flex -space-x-2', className)} {...props}>
      {visibleChildren.map((child, index) => (
        <div key={index} className="relative z-[auto]">
          {React.cloneElement(child as React.ReactElement<AvatarProps>, {
            size: size as 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl',
          })}
        </div>
      ))}
      {remainingCount > 0 && (
        <div
          className={cn(
            'flex items-center justify-center border-2 border-white',
            shapeClasses.circle,
            sizeClasses[size as 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'],
            'bg-white dark:bg-slate-900 font-medium text-neutral-600'
          )}
        >
          +{remainingCount}
        </div>
      )}
    </div>
  );
}

