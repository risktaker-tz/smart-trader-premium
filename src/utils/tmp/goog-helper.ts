const goog: Record<string, any> = {};

goog.inherits = function (childCtor: any, parentCtor: any) {
    function tempCtor() {}
    tempCtor.prototype = parentCtor.prototype;
    childCtor.superClass_ = parentCtor.prototype;
    // eslint-disable-next-line new-cap
    childCtor.prototype = new (tempCtor as any)();
    childCtor.prototype.constructor = childCtor;

    childCtor.base = function (me: any, methodName: any, ...args: any[]) {
        return parentCtor.prototype[methodName].apply(me, args);
    };
};

goog.math = {};

goog.isDef = function (e: any) {
    return e !== undefined;
};

goog.math.Size = function (e: any, t: any) {
    this.width = e;
    this.height = t;
};

goog.isNumber = function (e: any) {
    return /^\s*-?\d+(\.\d+)?\s*$/.test(e);
};

goog.dom = {};

goog.dom.removeNode = function (node: any) {
    if (node && node.parentNode) {
        node.parentNode.removeChild(node);
    }
};

goog.math.Coordinate = function (e: any, t: any) {
    this.x = goog.isDef(e) ? e : 0;
    this.y = goog.isDef(t) ? t : 0;
};

goog.math.Coordinate.prototype.scale = function (e: any, t: any) {
    // eslint-disable-next-line no-param-reassign
    t = goog.isNumber(t) ? t : e;
    this.x *= e;
    this.y *= t;
    return this;
};

goog.math.Coordinate.difference = function (coord1: any, coord2: any) {
    return new goog.math.Coordinate(coord1.x - coord2.x, coord1.y - coord2.y);
};

export default goog;
