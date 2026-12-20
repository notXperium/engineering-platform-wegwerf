import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { SysNode } from './store';
import { toggleFromNode } from './bridge';

// The "Kasten": title, code (monospace), status mark, one line of extra text, handles.
function ElementNodeImpl({ data, selected }: NodeProps<SysNode>) {
  const el = data.el;
  return (
    <div className={`sys-node sys-el${selected ? ' sel' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="row1">
        <span className={`st st-${el.status}`} title={el.status} />
        <span className="title">{el.title}</span>
      </div>
      <div className="code">{el.code}</div>
      <div className="detail">{el.info}</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function GroupNodeImpl({ id, data, selected }: NodeProps<SysNode>) {
  const el = data.el;
  return (
    <div className={`sys-group${selected ? ' sel' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="sys-header">
        <button className="tgl nodrag" onClick={(e) => toggleFromNode(id, e.timeStamp)} title="zuklappen">▾</button>
        <span className={`st st-${el.status}`} />
        <span className="title">{el.title}</span>
        <span className="code">{el.code}</span>
        <span className="cnt">{data.childCount}</span>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

function CollapsedNodeImpl({ id, data, selected }: NodeProps<SysNode>) {
  const el = data.el;
  return (
    <div className={`sys-node sys-collapsed${selected ? ' sel' : ''}`}>
      <Handle type="target" position={Position.Left} />
      <div className="row1">
        <button className="tgl nodrag" onClick={(e) => toggleFromNode(id, e.timeStamp)} title="aufklappen">▸</button>
        <span className={`st st-${el.status}`} />
        <span className="title">{el.title}</span>
      </div>
      <div className="code">{el.code}</div>
      <div className="detail">{data.childCount} Elemente (zugeklappt)</div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

// "standard": plain components; "optimized": memoized components
export const nodeTypesStandard = { element: ElementNodeImpl, group: GroupNodeImpl, collapsed: CollapsedNodeImpl };
export const nodeTypesMemo = { element: memo(ElementNodeImpl), group: memo(GroupNodeImpl), collapsed: memo(CollapsedNodeImpl) };
