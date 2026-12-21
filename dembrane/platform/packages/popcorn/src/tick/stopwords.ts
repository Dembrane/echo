// The upstream review page's stopwords, so hosts see the matches the facilitator saw.
export const STOP = new Set(
  (
    "a an the and or but of to in on for with at by from as is are was were be been being it " +
    "its this that these those we you they he she i not no do does did can could should would " +
    "will shall may might must have has had there their them our your his her about into over " +
    "under more most than then so if when while what which who whom whose how why all any each " +
    "few other some such only own same too very s t just don now"
  ).split(" "),
);
