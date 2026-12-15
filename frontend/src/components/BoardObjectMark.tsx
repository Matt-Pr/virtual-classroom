import { memo, useLayoutEffect, useRef } from "react";
import { boardObjectNode, type BoardObject } from "../boardObjects";

export const BoardObjectMark = memo(function BoardObjectMark({ element, transform }: { element: BoardObject; transform?: string }) {
  const target = useRef<SVGGElement>(null);
  useLayoutEffect(() => { target.current?.replaceChildren(boardObjectNode(element)); }, [element]);
  return <g ref={target} transform={transform} data-board-object={element.type} />;
});
